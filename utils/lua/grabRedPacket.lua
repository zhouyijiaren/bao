-- 抢红包原子操作脚本
local packet_id = KEYS[1]
local user_id = KEYS[2]

if not packet_id or not user_id then
    return {"err", "invalid_params"}
end

local count_key = "red_packet:" .. packet_id .. ":count"
local amount_key = "red_packet:" .. packet_id .. ":amount"
local users_key = "red_packet:" .. packet_id .. ":users"

-- 检查库存
local count_str = redis.call("get", count_key)
if not count_str then
    return {"err", "packet_not_found"}
end

local remaining_count = tonumber(count_str)
if not remaining_count or remaining_count <= 0 then
    return {"err", "out_of_stock"}
end

-- 检查是否已抢
if redis.call("sismember", users_key, user_id) == 1 then
    return {"err", "already_grabbed"}
end

-- 获取剩余金额
local amount_str = redis.call("get", amount_key)
if not amount_str then
    return {"err", "packet_not_found"}
end

local remaining_amount = tonumber(amount_str)
if not remaining_amount or remaining_amount <= 0 then
    return {"err", "out_of_stock"}
end

-- 计算金额（二倍均值算法，以分为单位）
local amount = 1  -- 最小1分
if remaining_count > 1 then
    local avg = remaining_amount / remaining_count
    local max = avg * 2
    local min = 1  -- 最小1分
    -- 生成随机金额（分），向下取整
    amount = math.floor(math.random() * (max - min) + min)
    -- 确保不超过剩余金额，且至少1分
    if amount > remaining_amount then
        amount = remaining_amount
    end
    if amount < 1 then
        amount = 1
    end
else
    -- 最后一个，返回全部剩余金额
    amount = remaining_amount
end

-- 原子性更新
local new_count = remaining_count - 1
local new_amount = remaining_amount - amount

redis.call("set", count_key, new_count)
redis.call("set", amount_key, new_amount)
redis.call("sadd", users_key, user_id)

-- 使用数组格式返回，确保ioredis能正确解析
-- 格式: ["success", true, "amount", amount, "remaining_count", count, "remaining_amount", amount]
return {
    "success", 1,
    "amount", amount,
    "remaining_count", new_count,
    "remaining_amount", new_amount
}

