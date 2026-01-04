# 快速开始指南

## 前置要求

- Node.js >= 14
- Docker 和 Docker Compose
- npm 或 yarn

## 步骤 1: 启动基础设施

使用 Docker Compose 启动 Redis 和 PostgreSQL：

```bash
docker-compose up -d
```

等待服务启动完成（约10-20秒），可以查看日志：

```bash
docker-compose logs -f
```

## 步骤 2: 安装依赖

```bash
npm install
```

## 步骤 3: 配置环境变量

环境变量文件 `.env` 已经创建，默认配置适用于 Docker Compose 环境。

如需修改，编辑 `.env` 文件。

## 步骤 4: 启动服务

```bash
# 开发模式（自动重启）
npm run dev

# 或生产模式
npm start
```

服务启动后，你应该看到：

```
✅ Redis connected
✅ Database tables initialized
🚀 Server running on http://localhost:3000
```

## 步骤 5: 测试接口

### 初始化红包（压测前必须）

```bash
curl -X POST http://localhost:3000/api/red-packets/test-packet-001/init \
  -H "Content-Type: application/json" \
  -d '{"totalAmount": 100, "totalCount": 5}'
```

### 抢红包

```bash
curl -X POST http://localhost:3000/api/red-packets/test-packet-001/grab \
  -H "Content-Type: application/json" \
  -H "X-User-ID: user_123"
```

### 查询红包信息

```bash
curl http://localhost:3000/api/red-packets/test-packet-001
```

## 步骤 6: 运行验证测试（可选）

验证5个人抢红包，确保都能成功：

```bash
npm run verify
```

## 步骤 7: 运行性能压测

```bash
# 使用默认配置（1000并发，50000总请求）
npm run stress

# 自定义配置
STRESS_TEST_CONCURRENT=2000 STRESS_TEST_TOTAL=100000 npm run stress
```

压测脚本会自动：
1. 初始化红包（5个红包，总额100元）
2. 发送大量并发请求
3. 统计结果并输出报告

## 预期结果

- **总请求数**: 50000
- **成功数**: 5（只有5个红包）
- **失败数**: 49995（大部分是"已抢完"）
- **QPS**: 3000-5000（取决于机器性能）

## 故障排查

### Redis 连接失败

```bash
# 检查 Redis 是否运行
docker-compose ps

# 查看 Redis 日志
docker-compose logs redis
```

### 数据库连接失败

```bash
# 检查 PostgreSQL 是否运行
docker-compose ps

# 查看 PostgreSQL 日志
docker-compose logs postgres

# 测试连接
docker-compose exec postgres psql -U postgres -d red_packet_db
```

### 端口被占用

如果 3000、6379 或 5432 端口被占用，可以：

1. 修改 `.env` 中的端口配置
2. 修改 `docker-compose.yml` 中的端口映射

## 停止服务

```bash
# 停止应用（Ctrl+C）

# 停止 Docker 服务
docker-compose down

# 停止并删除数据卷
docker-compose down -v
```

