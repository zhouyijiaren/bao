const redis = require('../config/redis');
const { pool } = require('../config/database');
const DistributedLock = require('../utils/lock');
const fs = require('fs');
const path = require('path');

// 加载Lua脚本
const luaScript = fs.readFileSync(
  path.join(__dirname, '../utils/lua/grabRedPacket.lua'),
  'utf8'
);

// 本地内存缓存：记录已抢完的红包ID（避免无效的Redis请求）
// 格式: { packetId: timestamp }
const finishedPacketsCache = new Map();

// 清理过期的缓存（24小时）
setInterval(() => {
  const now = Date.now();
  const expireTime = 24 * 60 * 60 * 1000; // 24小时
  for (const [packetId, timestamp] of finishedPacketsCache.entries()) {
    if (now - timestamp > expireTime) {
      finishedPacketsCache.delete(packetId);
    }
  }
}, 60 * 60 * 1000); // 每小时清理一次

class RedPacketService {
  /**
   * 初始化红包到Redis（Mock数据用）
   */
  async initRedPacket(packetId, totalAmount, totalCount) {
    const countKey = `red_packet:${packetId}:count`;
    const amountKey = `red_packet:${packetId}:amount`;
    const usersKey = `red_packet:${packetId}:users`;

    // 转换为分（整数）
    const totalAmountInCents = Math.round(totalAmount * 100);

    await redis.set(countKey, totalCount);
    await redis.set(amountKey, totalAmountInCents);
    await redis.del(usersKey); // 清空已抢用户列表

    // 清除本地内存缓存
    finishedPacketsCache.delete(packetId);

    // 设置过期时间（24小时）
    await redis.expire(countKey, 86400);
    await redis.expire(amountKey, 86400);
    await redis.expire(usersKey, 86400);

    // 同时初始化数据库（存储为分）
    try {
      const result = await pool.query(
        `INSERT INTO red_packets 
         (id, user_id, total_amount, total_count, remaining_amount, remaining_count, type, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           remaining_amount = $5,
           remaining_count = $6,
           updated_at = NOW()
         RETURNING id, remaining_amount, remaining_count`,
        [
          packetId,
          'mock_user_000', // Mock user_id
          totalAmountInCents,  // 存储为分
          totalCount,
          totalAmountInCents,  // 存储为分
          totalCount,
          'random',
          'active'
        ]
      );
      console.log('✅ Database init success:', {
        packetId,
        rowsAffected: result.rowCount,
        data: result.rows[0],
        totalAmount: totalAmountInCents,
        totalCount
      });
    } catch (error) {
      console.error('❌ Database init error:', {
        message: error.message,
        code: error.code,
        detail: error.detail,
        packetId
      });
      throw error; // 抛出错误，让调用者知道初始化失败
    }

    return { success: true };
  }

  /**
   * 抢红包核心逻辑
   */
  async grabRedPacket(packetId, userId, retryCount = 0) {
    // 1. 快速检查本地内存缓存（完全避免Redis请求）
    if (finishedPacketsCache.has(packetId)) {
      return {
        success: false,
        code: 'OUT_OF_STOCK',
        message: '红包已抢完'
      };
    }

    // 2. 快速检查库存（过滤大部分请求）
    const countKey = `red_packet:${packetId}:count`;
    const remaining = await redis.get(countKey);

    if (!remaining || parseInt(remaining) <= 0) {
      // 库存为0，设置本地内存缓存（避免后续请求访问Redis）
      finishedPacketsCache.set(packetId, Date.now());
      return {
        success: false,
        code: 'OUT_OF_STOCK',
        message: '红包已抢完'
      };
    }

    // 2. 获取分布式锁（带重试机制）
    const lock = new DistributedLock(packetId, 5000);
    const acquired = await lock.acquire();

    if (!acquired) {
      // 锁获取失败，如果还有重试次数，则重试
      if (retryCount < 2) {
        // 指数退避：10ms, 20ms
        await new Promise(resolve => setTimeout(resolve, 10 * Math.pow(2, retryCount)));
        return this.grabRedPacket(packetId, userId, retryCount + 1);
      }
      
      // 重试次数用完，由于Lua脚本本身是原子的，可以直接执行
      // Lua脚本内部会检查库存和已抢状态，保证数据一致性
      // 这样可以减少锁失败的情况，提高并发性能
      return await this.executeGrabLogic(packetId, userId, null);
    }

    try {
      // 3. 双重检查库存
      const count = await redis.get(countKey);
      if (!count || parseInt(count) <= 0) {
        // 库存为0，设置本地内存缓存
        finishedPacketsCache.set(packetId, Date.now());
        return {
          success: false,
          code: 'OUT_OF_STOCK',
          message: '红包已抢完'
        };
      }

      // 4. 执行抢红包逻辑（提取为独立方法）
      return await this.executeGrabLogic(packetId, userId, lock);
    } finally {
      // 5. 释放锁
      if (lock && acquired) {
        await lock.release();
      }
    }
  }

  /**
   * 执行抢红包的核心逻辑（提取出来，支持无锁模式）
   */
  async executeGrabLogic(packetId, userId, lock) {
    try {
      // 执行Lua脚本（原子操作）
      let result;
      try {
        result = await redis.eval(
          luaScript,
          2, // KEYS数量
          packetId,
          userId
        );
      } catch (luaError) {
        console.error('Lua script execution error:', luaError);
        return {
          success: false,
          code: 'LUA_ERROR',
          message: '处理失败，请重试'
        };
      }

      // 检查是否返回空结果
      if (!result || (Array.isArray(result) && result.length === 0)) {
        console.error('❌ Lua script returned empty result');
        console.error('   Packet ID:', packetId);
        console.error('   User ID:', userId);
        // 检查Redis中的key是否存在
        const countKey = `red_packet:${packetId}:count`;
        const amountKey = `red_packet:${packetId}:amount`;
        const count = await redis.get(countKey);
        const amount = await redis.get(amountKey);
        console.error('   Redis count:', count, '(type:', typeof count, ')');
        console.error('   Redis amount:', amount, '(type:', typeof amount, ')');
        
        // 如果key不存在或值为0，说明红包未初始化或已抢完
        if (!count || count === '0' || count === 0) {
          return {
            success: false,
            code: 'OUT_OF_STOCK',
            message: '红包已抢完或未初始化'
          };
        }
        
        return {
          success: false,
          code: 'EMPTY_RESULT',
          message: '处理失败，请重试'
        };
      }

      // Redis Lua脚本返回数组格式
      // 成功: ["success", 1, "amount", 100, "remaining_count", 4, "remaining_amount", 8725]
      // 错误: ["err", "out_of_stock"]
      let parsedResult = {};
      
      if (result && Array.isArray(result)) {
        if (result.length === 2 && result[0] === 'err') {
          // 错误格式: ["err", "out_of_stock"]
          parsedResult = { err: result[1] };
        } else if (result.length >= 2 && result.length % 2 === 0) {
          // 键值对数组格式: [key1, value1, key2, value2, ...]
          for (let i = 0; i < result.length; i += 2) {
            const key = result[i];
            const value = result[i + 1];
            if (key !== undefined && value !== undefined) {
              parsedResult[key] = value;
            }
          }
        } else {
          console.warn('Unexpected array format:', result);
        }
      } else if (result && typeof result === 'object' && result !== null) {
        // 已经是对象格式（某些情况下 ioredis 可能直接返回对象）
        parsedResult = result;
      } else {
        console.warn('Unexpected result type:', typeof result, result);
      }

      // 检查是否有错误
      if (parsedResult.err) {
        return {
          success: false,
          code: parsedResult.err === 'already_grabbed' ? 'ALREADY_GRABBED' : 'OUT_OF_STOCK',
          message: parsedResult.err === 'already_grabbed' ? '您已经抢过这个红包了' : '红包已抢完'
        };
      }

      // 检查是否成功（Lua 的 true 可能被解析为 1）
      const isSuccess = parsedResult.success === true || parsedResult.success === 1;
      if (!isSuccess) {
        // 如果解析失败，记录详细日志
        console.error('❌ Lua script parse error:');
        console.error('   Raw result:', result);
        console.error('   Result type:', typeof result, Array.isArray(result) ? '(array)' : '(not array)');
        console.error('   Parsed result:', parsedResult);
        console.error('   Has err:', !!parsedResult.err);
        console.error('   Has success:', parsedResult.success, 'Type:', typeof parsedResult.success);
        return {
          success: false,
          code: 'PARSE_ERROR',
          message: '处理失败，请重试'
        };
      }

      // Lua脚本返回的金额是分（整数）
      const amountInCents = parseInt(parsedResult.amount);
      const remainingCount = parseInt(parsedResult.remaining_count);

      // 如果库存减到0，设置本地内存缓存（避免后续请求访问Redis）
      if (remainingCount <= 0) {
        finishedPacketsCache.set(packetId, Date.now());
      }

      // 5. 同步写入数据库（存储为分）
      // 数据库写入失败，整体操作失败，需要回滚Redis
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // 插入抢红包记录（存储为分）
        const insertResult = await client.query(
          `INSERT INTO red_packet_records 
           (red_packet_id, user_id, amount, grabbed_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (red_packet_id, user_id) DO NOTHING
           RETURNING id, amount`,
          [packetId, userId, amountInCents]
        );
        
        console.log('✅ Insert record result:', {
          packetId,
          userId,
          amount: amountInCents,
          rowsAffected: insertResult.rowCount,
          insertedId: insertResult.rows[0]?.id,
          insertedAmount: insertResult.rows[0]?.amount
        });

        // 如果插入失败（可能是重复），检查是否已存在
        if (insertResult.rowCount === 0) {
          // 检查是否是因为冲突（已存在）
          const checkResult = await client.query(
            `SELECT id, amount FROM red_packet_records 
             WHERE red_packet_id = $1 AND user_id = $2`,
            [packetId, userId]
          );
          if (checkResult.rows.length > 0) {
            console.warn('⚠️  Record already exists:', {
              packetId,
              userId,
              existingAmount: checkResult.rows[0].amount
            });
            // 如果已存在，回滚事务，返回已抢过
            await client.query('ROLLBACK');
            await this.rollbackRedis(packetId, userId, amountInCents);
            return {
              success: false,
              code: 'ALREADY_GRABBED',
              message: '您已经抢过这个红包了'
            };
          }
        }

        // 更新红包剩余信息（存储为分）
        const updateResult = await client.query(
          `UPDATE red_packets 
           SET remaining_count = remaining_count - 1,
               remaining_amount = remaining_amount - $1,
               updated_at = NOW()
           WHERE id = $2
           RETURNING remaining_count, remaining_amount`,
          [amountInCents, packetId]
        );
        
        console.log('✅ Update packet result:', {
          packetId,
          rowsAffected: updateResult.rowCount,
          remainingCount: updateResult.rows[0]?.remaining_count,
          remainingAmount: updateResult.rows[0]?.remaining_amount
        });

        // 检查更新是否成功
        if (updateResult.rowCount === 0) {
          throw new Error(`红包不存在: ${packetId}`);
        }

        await client.query('COMMIT');
        console.log('✅ Database transaction committed successfully');
      } catch (dbError) {
        await client.query('ROLLBACK');
        console.error('❌ Database error:', {
          message: dbError.message,
          code: dbError.code,
          detail: dbError.detail,
          packetId,
          userId,
          amountInCents
        });
        
        // 回滚Redis操作（amountInCents是分）
        await this.rollbackRedis(packetId, userId, amountInCents);
        
        return {
          success: false,
          code: 'DB_ERROR',
          message: '系统错误，请稍后重试'
        };
      } finally {
        client.release();
      }

      // 返回时转换为元（显示给用户）
      const amountInYuan = (amountInCents / 100).toFixed(2);

      return {
        success: true,
        data: {
          amount: parseFloat(amountInYuan),  // 返回元，保留2位小数
          remainingCount: remainingCount,
          message: '恭喜您抢到红包！'
        }
      };
    } catch (error) {
      console.error('Execute grab logic error:', error);
      return {
        success: false,
        code: 'EXECUTION_ERROR',
        message: '处理失败，请重试'
      };
    }
  }

  /**
   * 回滚Redis操作（数据库写入失败时）
   */
  async rollbackRedis(packetId, userId, amountInCents) {
    try {
      const countKey = `red_packet:${packetId}:count`;
      const amountKey = `red_packet:${packetId}:amount`;
      const usersKey = `red_packet:${packetId}:users`;

      await redis.incr(countKey);
      const currentAmount = parseInt(await redis.get(amountKey));
      await redis.set(amountKey, currentAmount + amountInCents);
      await redis.srem(usersKey, userId);
    } catch (error) {
      console.error('Rollback Redis error:', error);
    }
  }

  /**
   * 查询红包信息（Mock用）
   */
  async getRedPacketInfo(packetId) {
    const countKey = `red_packet:${packetId}:count`;
    const amountKey = `red_packet:${packetId}:amount`;

    const count = await redis.get(countKey);
    const amountInCents = await redis.get(amountKey);

    // 返回时转换为元（显示给用户）
    const amountInYuan = amountInCents ? (parseInt(amountInCents) / 100).toFixed(2) : '0.00';

    return {
      packetId,
      remainingCount: count ? parseInt(count) : 0,
      remainingAmount: parseFloat(amountInYuan)  // 返回元
    };
  }
}

module.exports = new RedPacketService();

