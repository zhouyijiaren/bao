# 抢红包后端服务

基于 Supabase (PostgreSQL) 和 Redis 的高并发抢红包后端服务。

## 系统设计

### 架构设计

```
用户请求 → API网关 → Redis快速过滤 → 分布式锁 → Lua原子操作 → 同步写MySQL → 返回结果
```

### 核心设计原则

1. **分层过滤**：Redis 快速过滤 99.99% 的无效请求
2. **原子操作**：使用 Lua 脚本保证 Redis 操作的原子性
3. **同步写库**：只有成功的请求才写数据库（数量很少，性能可接受）
4. **分布式锁**：防止并发问题

### 技术栈

- **后端框架**: Node.js + Express
- **数据库**: PostgreSQL (Supabase)
- **缓存**: Redis
- **并发控制**: Redis 分布式锁 + Lua 脚本

### 数据流设计

#### 抢红包流程

```
1. 用户发起抢红包请求
2. Redis 快速检查库存（过滤大部分请求）
3. 获取分布式锁（防止并发）
4. 双重检查库存
5. 执行 Lua 脚本（原子性更新 Redis）
   - 检查是否已抢
   - 计算金额（二倍均值算法）
   - 更新库存和金额
   - 记录已抢用户
6. 同步写入 PostgreSQL
7. 释放锁
8. 返回结果
```

#### 数据量分析

```
场景：50万人抢5个红包

请求分布：
- 总请求：500,000
- Redis 过滤：499,995 (99.999%)
- 成功抢到：5 (0.001%)
- 数据库写入：5次

结论：同步写数据库完全没问题！
```

### 数据库设计

#### 红包表 (red_packets)

```sql
CREATE TABLE red_packets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  total_amount DECIMAL(10,2) NOT NULL,
  total_count INTEGER NOT NULL,
  remaining_amount DECIMAL(10,2) NOT NULL,
  remaining_count INTEGER NOT NULL,
  type VARCHAR(20) NOT NULL DEFAULT 'random',
  status VARCHAR(20) DEFAULT 'active',
  expire_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);
```

#### 抢红包记录表 (red_packet_records)

```sql
CREATE TABLE red_packet_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  red_packet_id UUID NOT NULL,
  user_id UUID NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  grabbed_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(red_packet_id, user_id)
);
```

### Redis 设计

#### Key 设计

```
red_packet:{packet_id}:count          # 剩余数量
red_packet:{packet_id}:amount         # 剩余金额
red_packet:{packet_id}:users          # 已抢用户集合 (Set)
lock:{packet_id}                      # 分布式锁
```

### 金额分配算法

使用**二倍均值算法**保证公平性和随机性：

```javascript
if (remainingCount === 1) {
  return remainingAmount; // 最后一个，返回全部
}

const avg = remainingAmount / remainingCount;
const max = avg * 2;
const min = 0.01;
const amount = Math.random() * (max - min) + min;
return Math.floor(amount * 100) / 100; // 保留2位小数
```

### 并发控制

1. **Redis 分布式锁**：防止同一红包的并发操作
2. **Lua 脚本**：保证 Redis 操作的原子性
3. **双重检查**：获取锁后再次检查库存
4. **数据库事务**：保证数据库操作的原子性

### 性能优化

1. **Redis 快速过滤**：大部分请求在 Redis 层被过滤
2. **同步写库**：只有成功的请求才写数据库（数量很少）
3. **连接池**：数据库和 Redis 使用连接池
4. **索引优化**：数据库表添加必要索引

## 快速开始

### 使用 Docker Compose（推荐）

```bash
# 启动所有服务（Redis + PostgreSQL）
docker-compose up -d

# 查看服务状态
docker-compose ps

# 查看日志
docker-compose logs -f

# 停止服务
docker-compose down
```

### 手动启动

#### 1. 安装依赖

```bash
npm install
```

#### 2. 配置环境变量

复制 `.env.example` 到 `.env` 并修改配置：

```bash
cp .env.example .env
```

#### 3. 启动服务

```bash
# 开发模式
npm run dev

# 生产模式
npm start
```

### API 接口

#### 抢红包

```bash
POST /api/red-packets/:id/grab
Headers: 
  Content-Type: application/json
  X-User-ID: user_123 (可选，不传会自动生成)

Response:
{
  "success": true,
  "data": {
    "amount": 8.88,
    "remainingCount": 4,
    "message": "恭喜您抢到红包！"
  }
}
```

#### 初始化红包（Mock用）

```bash
POST /api/red-packets/:id/init
Body:
{
  "totalAmount": 100,
  "totalCount": 5
}
```

#### 查询红包信息

```bash
GET /api/red-packets/:id
```

## 验证测试

### 运行简单验证测试

验证5个人抢红包，确保都能成功并查看每个人的金额：

```bash
npm run verify
```

测试会：
1. 初始化一个100元、5个红包的红包
2. 5个人依次抢红包
3. 显示每个人的金额
4. 验证是否都成功
5. 验证金额总和是否正确（100元）
6. 验证剩余数量是否为0

## 性能压测

### 运行压测

```bash
# 使用默认配置（1000并发，50000总请求）
npm run stress

# 自定义配置
STRESS_TEST_CONCURRENT=2000 STRESS_TEST_TOTAL=100000 npm run stress
```

### 压测配置

在 `.env` 文件中配置：

```bash
STRESS_TEST_URL=http://localhost:3000
STRESS_TEST_CONCURRENT=1000      # 并发数
STRESS_TEST_TOTAL=50000          # 总请求数
STRESS_TEST_PACKET_ID=test-001   # 红包ID
```

### 压测结果示例

```
📊 压测结果
============================================================
总请求数:     50000
成功数:       5 (0.01%)
失败数:       49995 (99.99%)
  - 已抢完:   49990
  - 已抢过:   5
  - 其他错误: 0

总耗时:       12.34秒
QPS:          4051.87

响应时间统计 (ms):
  平均:        24.56
  P50:         18
  P95:         45
  P99:         78
  最小:        5
  最大:        156
============================================================
```

## 项目结构

```
bao/
├── README.md                 # 项目文档
├── package.json             # 依赖配置
├── docker-compose.yml       # Docker 编排
├── .env.example             # 环境变量示例
├── server.js                # 入口文件
├── config/
│   ├── redis.js             # Redis 配置
│   └── database.js          # 数据库配置
├── services/
│   └── redPacketService.js  # 抢红包核心服务
├── routes/
│   └── redPackets.js        # 路由
├── utils/
│   ├── lock.js              # 分布式锁
│   └── lua/
│       └── grabRedPacket.lua # Lua 脚本
└── scripts/
    └── stressTest.js        # 性能压测脚本
```

## 开发环境

### Docker Compose 服务

- **Redis**: 端口 6379
- **PostgreSQL**: 端口 5432
- **Node.js 应用**: 端口 3000

### 环境变量

详见 `.env.example` 文件。

## 注意事项

1. **数据 Mock**：当前版本使用 Mock 数据，生产环境需要完善用户认证等
2. **Redis 持久化**：建议配置 Redis 持久化，防止数据丢失
3. **数据库连接池**：根据实际负载调整连接池大小
4. **监控告警**：生产环境建议添加监控和告警

## License

MIT

