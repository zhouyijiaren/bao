require('dotenv').config();
const http = require('http');

// 压测配置
const config = {
  url: process.env.STRESS_TEST_URL || 'http://localhost:3000',
  packetId: process.env.STRESS_TEST_PACKET_ID || 'test-packet-001',
  concurrent: parseInt(process.env.STRESS_TEST_CONCURRENT) || 1000, // 并发数
  total: parseInt(process.env.STRESS_TEST_TOTAL) || 50000, // 总请求数
};

// 统计信息
const stats = {
  total: 0,
  success: 0,
  failed: 0,
  outOfStock: 0,
  alreadyGrabbed: 0,
  lockFailed: 0,
  errors: 0,
  startTime: null,
  endTime: null,
  responses: [], // 响应时间数组
};

// 发送请求
function sendRequest(userId) {
  return new Promise((resolve) => {
    const start = Date.now();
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
      const serverProcessTime = res.headers['x-process-time'] ? parseInt(res.headers['x-process-time']) : null;
      const serviceTime = res.headers['x-service-time'] ? parseInt(res.headers['x-service-time']) : null;
      
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        const clientTotalTime = Date.now() - start; // 客户端总耗时（包括网络）
        const networkTime = serverProcessTime ? clientTotalTime - serverProcessTime : null;
        
        stats.responses.push(clientTotalTime);
        if (serverProcessTime) {
          stats.serverTimes = stats.serverTimes || [];
          stats.serverTimes.push(serverProcessTime);
        }
        if (networkTime) {
          stats.networkTimes = stats.networkTimes || [];
          stats.networkTimes.push(networkTime);
        }
        stats.total++;

        try {
          const result = JSON.parse(data);
          if (result.success) {
            stats.success++;
          } else {
            stats.failed++;
            if (result.code === 'OUT_OF_STOCK') {
              stats.outOfStock++;
            } else if (result.code === 'ALREADY_GRABBED') {
              stats.alreadyGrabbed++;
            } else if (result.code === 'LOCK_FAILED') {
              stats.lockFailed++;
            } else {
              stats.errors++;
            }
          }
        } catch (e) {
          stats.errors++;
        }

        resolve();
      });
    });

    req.on('error', (error) => {
      stats.errors++;
      stats.failed++;
      stats.total++;
      stats.responses.push(5000); // 超时时间
      resolve();
    });

    req.on('timeout', () => {
      req.destroy();
      stats.errors++;
      stats.failed++;
      stats.total++;
      stats.responses.push(5000);
      resolve();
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
      totalCount: 5, // 只有5个红包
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
            console.log('✅ 红包初始化成功');
            resolve();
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

// 执行压测
async function runStressTest() {
  console.log('🚀 开始性能压测...');
  console.log(`📊 配置: ${config.concurrent}并发, 总共${config.total}请求`);
  console.log(`🎯 目标红包: ${config.packetId}`);
  console.log('');

  // 初始化红包
  try {
    await initRedPacket();
    await new Promise(resolve => setTimeout(resolve, 1000)); // 等待1秒
  } catch (error) {
    console.error('❌ 初始化红包失败:', error.message);
    console.error('   请确保服务已启动: npm start');
    process.exit(1);
  }

  stats.startTime = Date.now();

  // 分批发送请求
  let sent = 0;
  const batchSize = config.concurrent;

  while (sent < config.total) {
    const batch = [];
    const currentBatchSize = Math.min(batchSize, config.total - sent);

    for (let i = 0; i < currentBatchSize; i++) {
      const userId = `user_${sent + i}_${Date.now()}_${Math.random()}`;
      batch.push(sendRequest(userId));
    }

    await Promise.all(batch);
    sent += currentBatchSize;

    // 显示进度
    if (sent % 1000 === 0 || sent >= config.total) {
      const progress = ((sent / config.total) * 100).toFixed(1);
      const elapsed = (Date.now() - stats.startTime) / 1000;
      const currentQps = (sent / elapsed).toFixed(2);
      console.log(`📈 进度: ${sent}/${config.total} (${progress}%) | QPS: ${currentQps} | 成功: ${stats.success}`);
    }
  }

  // 等待所有请求完成（最多等待10秒）
  let waitCount = 0;
  while (stats.total < config.total && waitCount < 100) {
    await new Promise(resolve => setTimeout(resolve, 100));
    waitCount++;
  }

  stats.endTime = Date.now();
  printResults();
}

// 打印结果
function printResults() {
  const duration = (stats.endTime - stats.startTime) / 1000; // 秒
  const qps = (stats.total / duration).toFixed(2);
  
  // 计算客户端总耗时统计（包括网络）
  const sorted = stats.responses.sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const p99 = sorted[Math.floor(sorted.length * 0.99)];
  const avg = stats.responses.length > 0 
    ? (stats.responses.reduce((a, b) => a + b, 0) / stats.responses.length).toFixed(2)
    : 0;
  const min = sorted[0] || 0;
  const max = sorted[sorted.length - 1] || 0;

  // 计算服务器处理时间统计
  let serverAvg = 0, serverP50 = 0, serverP95 = 0, serverP99 = 0;
  if (stats.serverTimes && stats.serverTimes.length > 0) {
    const sortedServer = stats.serverTimes.sort((a, b) => a - b);
    serverP50 = sortedServer[Math.floor(sortedServer.length * 0.5)];
    serverP95 = sortedServer[Math.floor(sortedServer.length * 0.95)];
    serverP99 = sortedServer[Math.floor(sortedServer.length * 0.99)];
    serverAvg = (stats.serverTimes.reduce((a, b) => a + b, 0) / stats.serverTimes.length).toFixed(2);
  }

  // 计算网络传输时间统计
  let networkAvg = 0, networkP50 = 0;
  if (stats.networkTimes && stats.networkTimes.length > 0) {
    const sortedNetwork = stats.networkTimes.sort((a, b) => a - b);
    networkP50 = sortedNetwork[Math.floor(sortedNetwork.length * 0.5)];
    networkAvg = (stats.networkTimes.reduce((a, b) => a + b, 0) / stats.networkTimes.length).toFixed(2);
  }

  console.log('\n' + '='.repeat(70));
  console.log('📊 压测结果');
  console.log('='.repeat(70));
  console.log(`总请求数:     ${stats.total}`);
  console.log(`成功数:       ${stats.success} (${(stats.success/stats.total*100).toFixed(2)}%)`);
  console.log(`失败数:        ${stats.failed} (${(stats.failed/stats.total*100).toFixed(2)}%)`);
  console.log(`   - 已抢完:    ${stats.outOfStock}`);
  console.log(`   - 已抢过:    ${stats.alreadyGrabbed}`);
  console.log(`   - 锁失败:    ${stats.lockFailed}`);
  console.log(`   - 其他错误:  ${stats.errors}`);
  console.log('');
  console.log(`总耗时:        ${duration.toFixed(2)}秒`);
  console.log(`QPS:           ${qps}`);
  console.log('');
  console.log('⏱️  客户端总耗时 (ms) - 包括网络传输:');
  console.log(`  平均:        ${avg}`);
  console.log(`  P50:         ${p50 || 0}`);
  console.log(`  P95:         ${p95 || 0}`);
  console.log(`  P99:         ${p99 || 0}`);
  console.log(`  最小:        ${min}`);
  console.log(`  最大:        ${max}`);
  console.log('');
  if (stats.serverTimes && stats.serverTimes.length > 0) {
    console.log('⚙️  服务器处理时间 (ms) - 不包括网络:');
    console.log(`  平均:        ${serverAvg}`);
    console.log(`  P50:         ${serverP50 || 0}`);
    console.log(`  P95:         ${serverP95 || 0}`);
    console.log(`  P99:         ${serverP99 || 0}`);
  }
  if (stats.networkTimes && stats.networkTimes.length > 0) {
    console.log('');
    console.log('🌐 网络传输时间 (ms):');
    console.log(`  平均:        ${networkAvg}`);
    console.log(`  P50:         ${networkP50 || 0}`);
  }
  console.log('='.repeat(70));
  
  // 验证结果
  if (stats.success === 5) {
    console.log('✅ 验证通过: 成功抢到5个红包（符合预期）');
  } else {
    console.log(`⚠️  验证警告: 期望5个成功，实际${stats.success}个`);
  }
}

// 运行
runStressTest().catch(console.error);

