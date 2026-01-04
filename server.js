require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { initDatabase } = require('./config/database');
const redPacketRoutes = require('./routes/redPackets');

const app = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 请求日志中间件（记录服务器处理时间）
app.use((req, res, next) => {
  const start = Date.now();
  const requestId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  
  // 记录请求开始时间（用于调试）
  req._startTime = start;
  req._requestId = requestId;
  
  // 响应发送完成时记录（服务器处理时间，不包括网络传输）
  res.on('finish', () => {
    const serverProcessTime = Date.now() - start;
    // 只在开发环境或特定路径记录详细日志，避免日志过多
    if (process.env.NODE_ENV !== 'production' || req.path.includes('/grab')) {
      console.log(`[${requestId}] ${req.method} ${req.path} - ${res.statusCode} - 服务器处理: ${serverProcessTime}ms`);
    }
  });
  
  next();
});

// 健康检查
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    service: 'red-packet-service'
  });
});

// 路由
app.use('/api/red-packets', redPacketRoutes);

// 404处理
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: '接口不存在'
  });
});

// 错误处理
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    success: false,
    message: '服务器内部错误'
  });
});

// 启动服务器
async function start() {
  try {
    // 初始化数据库
    await initDatabase();
    
    app.listen(PORT, () => {
      console.log(`🚀 Server running on http://localhost:${PORT}`);
      console.log(`📊 Health check: http://localhost:${PORT}/health`);
      console.log(`🎯 API endpoint: http://localhost:${PORT}/api/red-packets/:id/grab`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

start();

