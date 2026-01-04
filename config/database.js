const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres', // 确保是字符串
  database: process.env.DB_NAME || 'red_packet_db',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  max: 20, // 连接池大小
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on('error', (err) => {
  console.error('❌ Database pool error:', err);
});

// 初始化数据库表（Mock数据用）
async function initDatabase() {
  try {
    // 创建表
    await pool.query(`
      CREATE TABLE IF NOT EXISTS red_packets (
        id VARCHAR(255) PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL,
        total_amount INTEGER NOT NULL,
        total_count INTEGER NOT NULL,
        remaining_amount INTEGER NOT NULL,
        remaining_count INTEGER NOT NULL,
        type VARCHAR(20) NOT NULL DEFAULT 'random',
        status VARCHAR(20) DEFAULT 'active',
        expire_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS red_packet_records (
        id VARCHAR(255) PRIMARY KEY DEFAULT gen_random_uuid()::text,
        red_packet_id VARCHAR(255) NOT NULL,
        user_id VARCHAR(255) NOT NULL,
        amount INTEGER NOT NULL,
        grabbed_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(red_packet_id, user_id)
      );
    `);

    // 创建索引
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_red_packets_status 
      ON red_packets(status);
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_records_red_packet 
      ON red_packet_records(red_packet_id);
    `);

    console.log('✅ Database tables initialized');
  } catch (error) {
    console.error('❌ Database init error:', error);
    throw error;
  }
}

module.exports = { pool, initDatabase };

