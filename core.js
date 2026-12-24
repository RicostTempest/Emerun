import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const root = path.dirname(fileURLToPath(import.meta.url));
export const local = process.env.EMERUN_DATA || path.join(root, ".local");
export const seed = {
  tools: [
    {
      id: "node",
      name: "Node.js " + process.versions.node,
      type: "Node.js",
      exe: process.execPath,
      home: path.dirname(process.execPath),
    },
  ],
  configs: ["local", "test", "build"].map((profile, i) => ({
    id: profile,
    name: ["本地服务", "测试服务", "构建检查"][i],
    app: "示例应用",
    profile,
    tool: "node",
    cwd: root,
    args: i === 2 ? ["--check", "demo.js"] : ["demo.js"],
    kind: i === 2 ? "构建" : "启动",
    env: i === 2 ? {} : { APP_ENV: profile, PORT: String(18761 + i) },
    allow: false,
  })),
};
export function check(ok, msg) {
  if (!ok) throw Error(msg);
}
export function variables(raw) {
  const env = {};
  for (const [key, val] of Object.entries(raw)) {
    check(
      /^[A-Za-z_][A-Za-z_0-9]*$/.test(key) &&
        typeof val === "string" &&
        !val.includes("\0"),
      "变量格式错误 " + key,
    );
    check(!Object.hasOwn(env, key.toUpperCase()), "重复变量 " + key);
    env[key.toUpperCase()] = val;
  }
  return env;
}
export function resolve(config, tools) {
  const tool = tools.find((t) => t.id === config.tool);
  check(tool, "请选择本地工具");
  check(
    path.isAbsolute(config.cwd) &&
      fs.statSync(config.cwd, { throwIfNoEntry: false })?.isDirectory(),
    "工作目录不存在",
  );
  check(
    path.isAbsolute(tool.exe) &&
      fs.statSync(tool.exe, { throwIfNoEntry: false })?.isFile(),
    "找不到执行文件",
  );
  check(
    path.isAbsolute(tool.home) &&
      fs.statSync(tool.home, { throwIfNoEntry: false })?.isDirectory(),
    "安装目录不存在",
  );
  check(
    Array.isArray(config.args) &&
      config.args.every((x) => typeof x === "string" && !x.includes("\0")),
    "参数格式错误",
  );
  const env = {};
  for (const key of [
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "PATHEXT",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "HOMEDRIVE",
    "HOMEPATH",
    "HOME",
    "LANG",
    "USERNAME",
  ])
    if (process.env[key]) env[key] = process.env[key];
  env.PATH = [
    path.dirname(tool.exe),
    ...(process.platform === "win32"
      ? [path.join(process.env.SystemRoot, "System32"), process.env.SystemRoot]
      : ["/usr/bin", "/bin"]),
  ].join(path.delimiter);
  Object.assign(env, variables(config.env));
  let exe = tool.exe,
    args = config.args;
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(exe)) {
    check(
      [exe, ...args].every((x) => !/[&|%<>^"!\r\n()]/.test(x)),
      "批处理参数包含不支持的特殊字符",
    );
    args = [
      "/d",
      "/s",
      "/c",
      '"' + [exe, ...args].map((x) => '"' + x + '"').join(" ") + '"',
    ];
    exe = process.env.ComSpec;
    return { exe, args, env, windowsVerbatimArguments: true };
  }
  return { exe, args, env };
}

// Only rewrite an existing, explicit port. Never invent a variable for a tool.
export function portBinding(c) {
  const args = c.args;
  for (let i = 0; i < args.length; i++) {
    const m = /^(--port|--server\.port|-Dserver\.port)(?:=(\d+))?$/.exec(
      args[i],
    );
    if (!m) continue;
    const port = Number(m[2] ?? args[i + 1]);
    if (Number.isInteger(port) && port > 0 && port <= 65535)
      return {
        key: m[1],
        index: m[2] ? i : i + 1,
        prefix: m[2] ? m[1] + "=" : "",
        port,
      };
  }
  for (const key of ["WEB_PORT", "OMNI_MODULE_PORT", "SERVER_PORT", "PORT"]) {
    const port = Number(c.env[key]);
    if (Number.isInteger(port) && port > 0 && port <= 65535)
      return { key, port };
  }
  return null;
}
export function instanceConfig(c, port) {
  const b = portBinding(c);
  const clone = { ...c, args: [...c.args], env: { ...c.env } };
  if (!b) {
    check(port == null, "当前配置没有可覆盖的端口");
    return clone;
  }
  check(
    Number.isInteger(port) && port > 0 && port <= 65535,
    "请输入 1 到 65535 的端口",
  );
  check(port !== b.port, "请使用不同于默认配置的端口");
  if (b.index != null) clone.args[b.index] = b.prefix + port;
  else clone.env[b.key] = String(port);
  return clone;
}
