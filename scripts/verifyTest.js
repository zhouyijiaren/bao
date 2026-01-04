require('dotenv').config();
const http = require('http');

// 配置
const config = {
  url: process.env.STRESS_TEST_URL || 'http://localhost:3000',
  packetId: 'verify-test-001',
};

// 测试结果
const results = [];

// 发送抢红包请求
function grabRedPacket(userId) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({ userId });

    const url = new URL(`${config.url}/api/red-packets/${config.packetId}/grab`);
    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'X-User-ID': userId,
      },
      timeout: 5000,
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          resolve(result);
        } catch (e) {
          reject(new Error('解析响应失败: ' + data));
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('请求超时'));
    });

    req.write(postData);
    req.end();
  });
}

// 初始化红包
async function initRedPacket() {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({
      totalAmount: 100,
      totalCount: 5, // 5个红包
    });

    const url = new URL(`${config.url}/api/red-packets/${config.packetId}/init`);
    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
      timeout: 5000,
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          if (result.success) {
            resolve(result);
          } else {
            reject(new Error('初始化失败: ' + result.message));
          }
        } catch (e) {
          reject(new Error('解析响应失败'));
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('初始化超时'));
    });

    req.write(postData);
    req.end();
  });
}

// 查询红包信息
async function getRedPacketInfo() {
  return new Promise((resolve, reject) => {
    const url = new URL(`${config.url}/api/red-packets/${config.packetId}`);
    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'GET',
      timeout: 5000,
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          resolve(result);
        } catch (e) {
          reject(new Error('解析响应失败'));
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('查询超时'));
    });

    req.end();
  });
}

// 执行测试
async function runTest() {
  console.log('🧪 开始验证测试...\n');

  try {
    // 1. 初始化红包
    console.log('📦 初始化红包（总额100元，5个红包）...');
    await initRedPacket();
    console.log('✅ 红包初始化成功\n');

    // 等待一下确保初始化完成
    await new Promise(resolve => setTimeout(resolve, 500));

    // 2. 查询初始状态
    console.log('📊 查询红包初始状态...');
    const initialInfo = await getRedPacketInfo();
    console.log(`   剩余数量: ${initialInfo.data.remainingCount}`);
    console.log(`   剩余金额: ${initialInfo.data.remainingAmount}元\n`);

    // 3. 5个人依次抢红包
    console.log('🎯 开始抢红包（5个人依次抢）...\n');
    const users = ['user_1', 'user_2', 'user_3', 'user_4', 'user_5'];

    for (let i = 0; i < users.length; i++) {
      const userId = users[i];
      console.log(`[${i + 1}/5] ${userId} 正在抢红包...`);
      
      try {
        const result = await grabRedPacket(userId);
        
        if (result.success) {
          const amount = result.data.amount;
          const remaining = result.data.remainingCount;
          results.push({
            userId,
            success: true,
            amount: amount,
            remainingCount: remaining
          });
          console.log(`   ✅ 成功！抢到 ${amount}元，剩余 ${remaining}个`);
        } else {
          results.push({
            userId,
            success: false,
            error: result.message || result.code
          });
          console.log(`   ❌ 失败：${result.message || result.code}`);
        }
      } catch (error) {
        results.push({
          userId,
          success: false,
          error: error.message
        });
        console.log(`   ❌ 错误：${error.message}`);
      }
      
      // 稍微延迟，避免并发问题
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    // 4. 查询最终状态
    console.log('\n📊 查询红包最终状态...');
    const finalInfo = await getRedPacketInfo();
    console.log(`   剩余数量: ${finalInfo.data.remainingCount}`);
    console.log(`   剩余金额: ${finalInfo.data.remainingAmount}元\n`);

    // 5. 打印测试结果
    console.log('='.repeat(70));
    console.log('📋 测试结果汇总');
    console.log('='.repeat(70));
    
    const successCount = results.filter(r => r.success).length;
    const failedCount = results.filter(r => !r.success).length;
    
    console.log(`总测试人数: ${results.length}`);
    console.log(`成功人数:   ${successCount}`);
    console.log(`失败人数:   ${failedCount}\n`);

    if (successCount > 0) {
      console.log('✅ 成功抢到红包的用户：');
      let totalAmount = 0;
      results.filter(r => r.success).forEach((r, index) => {
        console.log(`   ${index + 1}. ${r.userId}: ${r.amount.toFixed(2)}元`);
        totalAmount += r.amount;
      });
      console.log(`\n   总金额: ${totalAmount.toFixed(2)}元`);
      console.log(`   平均金额: ${(totalAmount / successCount).toFixed(2)}元`);
    }

    if (failedCount > 0) {
      console.log('\n❌ 失败的用户：');
      results.filter(r => !r.success).forEach((r, index) => {
        console.log(`   ${index + 1}. ${r.userId}: ${r.error}`);
      });
    }

    // 6. 验证结果
    console.log('\n' + '='.repeat(70));
    console.log('🔍 验证结果');
    console.log('='.repeat(70));
    
    const allSuccess = successCount === 5 && failedCount === 0;
    const amountSum = results.filter(r => r.success).reduce((sum, r) => sum + r.amount, 0);
    const amountValid = Math.abs(amountSum - 100) < 0.01; // 允许0.01元的误差（浮点数精度）
    const remainingValid = finalInfo.data.remainingCount === 0;
    
    console.log(`✅ 5个人都成功: ${allSuccess ? '通过' : '失败'}`);
    console.log(`✅ 金额总和正确 (${amountSum.toFixed(2)}元): ${amountValid ? '通过' : '失败'}`);
    console.log(`✅ 剩余数量为0: ${remainingValid ? '通过' : '失败'}`);
    
    if (allSuccess && amountValid && remainingValid) {
      console.log('\n🎉 所有验证通过！');
      process.exit(0);
    } else {
      console.log('\n⚠️  部分验证失败，请检查！');
      process.exit(1);
    }

  } catch (error) {
    console.error('\n❌ 测试执行失败:', error.message);
    console.error('   请确保服务已启动: npm start');
    process.exit(1);
  }
}

// 运行测试
runTest();

