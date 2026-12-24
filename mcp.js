import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import { local } from "./core.js";
const server = new McpServer({ name: "emerun", version: "0.1.0" });
function register(name, description, op, inputSchema) {
  server.registerTool(name, { description, inputSchema }, async (data) => {
    try {
      const { url, token } = JSON.parse(
        fs.readFileSync(local + "/session.json"),
      );
      const res = await fetch(url + "/api", {
        method: "POST",
        headers: { authorization: token },
        body: JSON.stringify({ op, id: data.id, data }),
      });
      const result = await res.json();
      if (result.error) throw Error(result.error);
      return {
        content: [{ type: "text", text: JSON.stringify(result.value) }],
      };
    } catch (e) {
      return {
        isError: true,
        content: [
          { type: "text", text: "请确认本地工作台正在运行。" + e.message },
        ],
      };
    }
  });
}
register(
  "list_workspace",
  "列出工具、配置和实例，running 只表示进程运行，不能证明业务就绪",
  "list",
  {},
);
register(
  "draft_config",
  "创建待用户审核的配置，参数按 argv 分项，不填密码和密钥。tool 为工具 ID",
  "draft",
  {
    app: z.string(),
    name: z.string(),
    kind: z.enum(["启动", "构建", "脚本"]),
    profile: z.string(),
    tool: z.string(),
    cwd: z.string(),
    args: z.array(z.string()),
    env: z.record(z.string(), z.string()),
  },
);
register("start_config", "按已授权配置 ID 执行，existing 表示复用", "start", {
  id: z.string(),
});
register("stop_instance", "仅停止由 MCP 启动的实例，传实例 ID", "stop", {
  id: z.string(),
});
register(
  "start_instance",
  "启动已授权的保留实例，传 profiles 中的 ID。仅按预设版本运行。",
  "launchProfile",
  { id: z.string() },
);
await server.connect(new StdioServerTransport());
