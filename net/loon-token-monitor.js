/**
 * Loon x-auth-token 监控脚本
 *
 * 用法：Loon ≥ 3.5.1 (983) 在 [Script] 段挂载，Bark key 写在参数里，不进仓库：
 *   request if ${url} ~= /^https?:\/\/([a-z0-9-]+\.)*lggafw\.com/i then script("loon-token-monitor.js", "bark=https://api.day.app/你的KEY") with tag="Token监控", timeout=10
 *   加域名就在正则里添分支（或另起一行挂同一个脚本），存储和推送自动按域名分开：
 *   request if ${url} ~= /^https?:\/\/([a-z0-9-]+\.)*(lggafw\.com|example\.com)/i then script("loon-token-monitor.js", "bark=https://api.day.app/你的KEY") with tag="Token监控", timeout=10
 *   远程挂载把路径换成本仓库 raw 地址（分支以仓库为准）：
 *   https://raw.githubusercontent.com/xmaihh/Scripts/main/net/loon-token-monitor.js
 *   旧版语法（≤ 3.5.1 / 982）：
 *   http-request ^https?:\/\/([a-z0-9-]+\.)*(lggafw\.com|example\.com) script-path=loon-token-monitor.js,argument="bark=https://api.day.app/你的KEY",tag=Token监控,timeout=10
 *
 * 作用：
 *   1. 被动捕获：挂在请求上抓 x-auth-token，不主动调接口
 *   2. 按域名分桶独立存储，互不覆盖；变化才 Bark 推送（标题/分组带域名），未变化只记日志
 *   3. 无 token、长度越界、字符异常的请求原样放行，不碰已存 token
 *   4. Bark 推不出去时改发 Loon 本地通知，点击可复制 token
 *
 * 注意：
 *   1. 走 HTTPS 的域名要在 [MitM] 的 hostname 里加上（已有就追加到逗号列表）
 *      并装信任 CA，否则读不到请求头；纯 HTTP 不用管
 *   2. requires-body 保持 false：只在请求头阶段跑，不改请求
 *
 * 限制：域名匹配在 [Script] 配置里做，脚本按请求 host 分桶；同一系统的不同子域名算不同的桶。
 * 调整方式：改文件顶部的常量（header 名、长度/字符校验）即可，无需动实现部分。
 */

// ======== 可调参数 ========

// 监控的请求头字段名（匹配时大小写不敏感）
var TOKEN_HEADER = "x-auth-token";

// 兜底地址：真实 key 写在挂载参数 bark= 里（见文件头），参数优先于这里
var BARK_URL = "https://api.day.app/YOUR_BARK_KEY";

// token 宽松校验：长度区间 + 常见字符白名单（base64 字符在内）
var MIN_LEN = 16;
var MAX_LEN = 128;
var SAFE_RE = /^[A-Za-z0-9._\-+=\/]+$/;

// ======== 实现 ========

var host = requestHost($request.url) || "unknown";

// 1. 取请求头里的 token，拿不到就放行
var headers = ($request && $request.headers) || {};
var currentToken = pickHeader(headers, TOKEN_HEADER);
if (!currentToken) {
  console.log(host + " 未找到 " + TOKEN_HEADER);
  return $done({});
}

currentToken = String(currentToken).trim();

// 2. 长度或字符不对的当噪声放行
if (currentToken.length < MIN_LEN || currentToken.length > MAX_LEN) {
  console.log(host + " " + TOKEN_HEADER + " 长度不在范围: " + currentToken.length);
  return $done({});
}
if (!SAFE_RE.test(currentToken)) {
  console.log(host + " " + TOKEN_HEADER + " 包含非常见字符，跳过");
  return $done({});
}

// 3. 按域名分桶，和桶内旧值比对，变化才写存储并推送
var storageKey = "token:" + host;
var oldToken = $persistentStore.read(storageKey);

if (oldToken === currentToken) {
  console.log(host + " Token 未变化");
  console.log("当前Token: " + oldToken);
  return $done({});
}

console.log(host + " Token 已变化");
console.log("完整Token: " + currentToken);

if (!$persistentStore.write(currentToken, storageKey)) {
  console.log(host + " 写入存储失败，下次同 token 会重推");
}

// 4. Bark 推送，挂载参数的地址优先，推不出去改发本地通知
var barkUrl = parseArgument("bark") || BARK_URL;
var title = encodeURIComponent("Token已更新 " + host);
var body = encodeURIComponent(currentToken);
var url = barkUrl + "/" + title + "/" + body + "?group=" + host;

$httpClient.get(url, function (error, response) {
  var status = response && response.status;
  if (error || (status && status >= 300)) {
    var reason = error || ("HTTP " + status);
    console.log(host + " Bark 推送失败: " + reason);
    $notification.post("Token已更新 " + host, "Bark 推送失败: " + reason, currentToken, { clipboard: currentToken });
  } else {
    console.log(host + " Bark 推送成功");
  }
  $done({});
});

// 从请求 URL 取主机名（小写），取不到给空串
function requestHost(u) {
  var m = String(u || "").match(/^https?:\/\/([^\/:?#]+)/i);
  return m ? m[1].toLowerCase() : "";
}

// 大小写不敏感地取请求头：X-Auth-Token / x-auth-token 都能拿到
function pickHeader(headers, name) {
  var lower = name.toLowerCase();
  for (var k in headers) {
    if (k.toLowerCase() === lower) return headers[k];
  }
  return null;
}

// 从挂载参数取键值：$argument 形如 "bark=https://...&foo=bar"，Loon 不解析，自己切
function parseArgument(name) {
  if (typeof $argument !== "string") return null;
  var m = $argument.match(new RegExp("(?:^|&)" + name + "=([^&]*)"));
  return m ? m[1] : null;
}
