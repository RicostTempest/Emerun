import http from "node:http";
const server = http.createServer((req, res) => {
  console.log(req.method, req.url);
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end("Emerun · " + process.env.APP_ENV + " · PID " + process.pid);
});
server.listen(Number(process.env.PORT), "127.0.0.1", () => {
  console.log("当前环境", process.env.APP_ENV, "· PID", process.pid);
  console.log("示例服务已监听 http://127.0.0.1:" + server.address().port);
  console.log("每次访问都会在此输出请求记录。");
});
