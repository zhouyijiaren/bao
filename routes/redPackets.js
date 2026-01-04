const express = require('express');
const router = express.Router();
const redPacketService = require('../services/redPacketService');

/**
 * 抢红包接口
 * POST /api/red-packets/:id/grab
 */
router.post('/:id/grab', async (req, res) => {
  const apiStartTime = Date.now();
  try {
    const { id: packetId } = req.params;
    // Mock用户ID（实际应该从token中获取）
    const userId = req.headers['x-user-id'] || req.body.userId || `user_${Date.now()}_${Math.random()}`;

    if (!packetId) {
      return res.status(400).json({
        success: false,
        message: '红包ID不能为空'
      });
    }

    const serviceStartTime = Date.now();
    const result = await redPacketService.grabRedPacket(packetId, userId);
    const serviceTime = Date.now() - serviceStartTime;

    // 在响应头中添加服务器处理时间（方便客户端对比）
    res.setHeader('X-Process-Time', `${Date.now() - apiStartTime}`);
    res.setHeader('X-Service-Time', `${serviceTime}`);

    if (result.success) {
      res.status(200).json(result);
    } else {
      const statusCode = result.code === 'OUT_OF_STOCK' ? 200 : 400;
      res.status(statusCode).json(result);
    }
  } catch (error) {
    console.error('Grab red packet error:', error);
    res.setHeader('X-Process-Time', `${Date.now() - apiStartTime}`);
    res.status(500).json({
      success: false,
      message: '服务器内部错误'
    });
  }
});

/**
 * 查询红包信息（Mock用）
 * GET /api/red-packets/:id
 */
router.get('/:id', async (req, res) => {
  try {
    const { id: packetId } = req.params;
    const info = await redPacketService.getRedPacketInfo(packetId);
    res.json({ success: true, data: info });
  } catch (error) {
    console.error('Get red packet info error:', error);
    res.status(500).json({
      success: false,
      message: '服务器内部错误'
    });
  }
});

/**
 * 初始化红包（Mock用，压测前调用）
 * POST /api/red-packets/:id/init
 */
router.post('/:id/init', async (req, res) => {
  try {
    const { id: packetId } = req.params;
    const { totalAmount = 100, totalCount = 5 } = req.body;

    await redPacketService.initRedPacket(packetId, totalAmount, totalCount);
    
    res.json({
      success: true,
      message: '红包初始化成功',
      data: { packetId, totalAmount, totalCount }
    });
  } catch (error) {
    console.error('Init red packet error:', error);
    res.status(500).json({
      success: false,
      message: '初始化失败'
    });
  }
});

module.exports = router;

