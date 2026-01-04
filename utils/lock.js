const redis = require('../config/redis');

class DistributedLock {
  constructor(key, ttl = 5000) {
    this.key = `lock:${key}`;
    this.ttl = ttl;
    this.identifier = `${Date.now()}-${Math.random()}`;
  }

  async acquire() {
    const result = await redis.set(
      this.key,
      this.identifier,
      'PX', // 毫秒
      this.ttl,
      'NX'  // 不存在才设置
    );
    return result === 'OK';
  }

  async release() {
    // Lua脚本保证原子性：只有锁的持有者才能释放
    const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
    return await redis.eval(script, 1, this.key, this.identifier);
  }

  async withLock(fn) {
    const acquired = await this.acquire();
    if (!acquired) {
      throw new Error('Failed to acquire lock');
    }
    try {
      return await fn();
    } finally {
      await this.release();
    }
  }
}

module.exports = DistributedLock;

