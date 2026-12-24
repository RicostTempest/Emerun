import { snapshot, refs, target, versionState } from "./versions.js";
import net from "node:net";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import {
  local,
  root,
  seed,
  resolve,
  variables,
  check,
  portBinding,
  instanceConfig,
} from "./core.js";
const exec = promisify(execFile);
fs.mkdirSync(local, { recursive: true });
const file = path.join(local, "config.json"),
  session = path.join(local, "session.json");
const db = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : seed;
db.profiles ??= [];
const preparing = new Set();
const runs = [],
  children = new Map(),
  token = randomUUID(),
  admin = randomUUID();
const save = () => {
  fs.writeFileSync(file + ".tmp", JSON.stringify(db, null, 2));
  fs.renameSync(file + ".tmp", file);
};
const publicRun = ({ log, overrides, ...info }) => info;
async function checkFree(port) {
  const probe = net.createServer();
  await new Promise((ok, fail) => {
    probe.once("error", (e) =>
      fail(Error("端口 " + port + " 不可用，请更换端口（" + e.code + "）")),
    );
    probe.listen({ host: "127.0.0.1", port, exclusive: true }, () =>
      probe.close(ok),
    );
  });
}
function instanceName(config, value, exclude) {
  const name = String(value ?? "").trim();
  check(
    name.length > 0 && name.length <= 48 && !/[\x00-\x1f]/.test(name),
    "实例名称应为 1 到 48 个字符",
  );
  check(
    !runs.some(
      (r) =>
        r.config === config &&
        r.id !== exclude &&
        !r.end &&
        r.instance === name,
    ),
    "该配置已有同名实例",
  );
  return name;
}
function start(c, source, extra = false, label, version, profileId) {
  const old = runs.find(
    (r) => r.config === c.id && !r.extra && children.has(r.id),
  );
  if (!extra && old) return { existing: true, ...publicRun(old) };
  const port = portBinding(c)?.port;
  let fallback = "默认实例";
  if (
    !label &&
    runs.some((r) => r.config === c.id && !r.end && r.instance === fallback)
  )
    fallback += " " + randomUUID().slice(0, 6);
  const instance = instanceName(c.id, label ?? fallback);
  if (port)
    check(
      !runs.some((r) => children.has(r.id) && r.port === port),
      "端口 " + port + " 已分配给其他实例",
    );
  const spec = resolve(c, db.tools);
  const r = {
    id: randomUUID(),
    config: c.id,
    port,
    extra,
    instance,
    name: c.name,
    app: c.app,
    profile: c.profile,
    source,
    time: Date.now(),
    state: "starting",
    version,
    profileId,
    log: "",
    keys: Object.keys(c.env),
    cwd: c.cwd,
    exe: spec.exe,
  };
  const proc = spawn(spec.exe, spec.args, {
    cwd: c.cwd,
    env: spec.env,
    windowsHide: true,
    windowsVerbatimArguments: spec.windowsVerbatimArguments,
    stdio: ["ignore", "pipe", "pipe"],
  });
  r.pid = proc.pid;
  children.set(r.id, proc);
  runs.unshift(r);
  const append = (s) => {
    r.log = (r.log + s).slice(-64000);
  };
  for (const stream of [proc.stdout, proc.stderr])
    stream.setEncoding("utf8").on("data", append);
  proc.on("spawn", () => {
    if (r.state === "starting") r.state = "running";
  });
  proc.on("error", (e) => {
    append(e.message);
    r.state = "failed";
  });
  proc.on("close", (code) => {
    r.code = code;
    r.end = Date.now();
    r.state =
      r.state === "stopping" ? "stopped" : code === 0 ? "done" : "failed";
    children.delete(r.id);
    const past = runs.filter((x) => x.end);
    for (const item of past.slice(80)) runs.splice(runs.indexOf(item), 1);
  });
  return publicRun(r);
}
async function stop(r) {
  const p = children.get(r.id);
  check(p?.pid && p.exitCode === null && p.signalCode === null, "实例已结束");
  r.state = "stopping";
  try {
    if (process.platform === "win32")
      await exec(
        path.join(process.env.SystemRoot, "System32", "taskkill.exe"),
        ["/PID", String(p.pid), "/T", "/F"],
        { windowsHide: true },
      );
    else p.kill();
  } catch (e) {
    if (children.has(r.id)) {
      r.state = "running";
      throw e;
    }
  }
}
async function pick(dir) {
  const code =
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms." +
    (dir ? "FolderBrowserDialog" : "OpenFileDialog") +
    '; $f=New-Object Windows.Forms.Form; $f.TopMost=$true; if($d.ShowDialog($f) -eq "OK"){$d.' +
    (dir ? "SelectedPath" : "FileName") +
    "}";
  return (
    await exec("powershell.exe", ["-NoProfile", "-STA", "-Command", code], {
      windowsHide: true,
    })
  ).stdout.trim();
}

const profilesFor = (c) => db.profiles.filter((p) => p.config === c.id);
async function inspectRun(r) {
  if (r.version && !r.end) r.version.status = await versionState(r);
}
let scanning = false;
setInterval(async () => {
  if (scanning) return;
  scanning = true;
  try {
    for (const r of children.size ? runs : []) if (!r.end) await inspectRun(r);
  } finally {
    scanning = false;
  }
}, 12000).unref();

async function launch(c, p, ai, saveOnly = false) {
  check(c && !c.draft, "请先审核并保存草稿");
  const existing = runs.find(
    (r) => !r.end && r.config === c.id && (p ? r.profileId === p.id : !r.extra),
  );
  if (existing) {
    await inspectRun(existing);
    if (
      ai &&
      existing.version &&
      !["源码未变", "已固定", "未验证"].includes(existing.version.status)
    )
      throw Error(existing.version.status + "，请先确认是否重启");
    return { existing: true, ...publicRun(existing) };
  }
  check(!preparing.has(c.id), "服务正在准备启动，请稍后重试");
  preparing.add(c.id);
  try {
    const initial = JSON.stringify([c, db.tools]);
    const clone = p ? instanceConfig(c, p.port) : { ...c };
    if (p) {
      check(c.kind === "启动", "仅支持启动配置");
      p.name = instanceName(c.id, p.name);
      check(
        !profilesFor(c).some((x) => x.id !== p.id && x.name === p.name),
        "已有同名实例",
      );
      clone.env = { ...clone.env, ...variables(p.env || {}) };
      if (p.args) clone.args = p.args;
      if (p.port)
        check(
          portBinding(clone)?.port === p.port,
          "自定义参数或环境变量覆盖了实例端口，请检查端口设置",
        );
      clone.cwd = await target(c, p);
      if (p.mode === "follow") p.resolved = (await snapshot(clone.cwd)).head;
      resolve(clone, db.tools);
    }
    const before = p?.before && db.configs.find((x) => x.id === p.before);
    if (p?.before)
      check(
        before &&
          !before.draft &&
          ["构建", "脚本"].includes(before.kind) &&
          (!ai || before.allow),
        "前置任务不存在或未授权",
      );
    function remember() {
      if (p?.keep && !db.profiles.includes(p)) {
        check(db.configs.includes(c), "配置已删除");
        db.profiles.push(p);
        save();
      }
    }
    if (saveOnly) {
      remember();
      return { saved: true };
    }
    const port = portBinding(clone)?.port;
    if (port) await checkFree(port);
    if (before) {
      const task = start(
        { ...before, cwd: clone.cwd },
        "本机",
        true,
        "前置 · " + randomUUID().slice(0, 8),
      );
      const proc = children.get(task.id);
      const code = await new Promise((ok) => proc.once("close", ok));
      check(code === 0, "前置任务失败，请在实例记录中查看日志");
    }
    const version = {
      ...(await snapshot(clone.cwd)),
      mode: p?.mode || "local",
      ref: p?.ref,
    };
    if (["fixed", "follow"].includes(version.mode)) {
      check(
        version.head &&
          !version.count &&
          version.head === (p.pin || p.resolved),
        "准备期间版本发生变化，请检查独立工作区",
      );
    }
    version.status = !version.head
      ? "未验证"
      : version.mode === "fixed"
        ? "已固定"
        : "源码未变";
    check(
      db.configs.includes(c) && JSON.stringify([c, db.tools]) === initial,
      "配置已变化，请重试",
    );
    const result = start(
      clone,
      ai ? "MCP" : "本机",
      !!p,
      p?.name,
      version,
      p?.id,
    );
    if (p)
      runs.find((r) => r.id === result.id).overrides = {
        args: p.args,
        env: Object.fromEntries(
          Object.keys(p.env || {}).map((key) => [key, true]),
        ),
        before: p.before,
      };
    remember();
    return result;
  } finally {
    preparing.delete(c.id);
  }
}
async function api(b, ai) {
  const c = db.configs.find((x) => x.id === b.id),
    r = runs.find((x) => x.id === b.id);
  const profile = db.profiles.find((x) => x.id === b.id);
  if (ai) {
    if (b.op === "list")
      return {
        tools: db.tools,
        configs: db.configs.map(
          ({ id, name, app, profile, kind, allow, env, tool }) => ({
            id,
            name,
            app,
            profile,
            kind,
            allow,
            tool,
            keys: Object.keys(env),
          }),
        ),
        profiles: db.profiles.map(
          ({ id, name, config, mode, ref, pin, allow }) => ({
            id,
            name,
            config,
            mode,
            ref,
            pin,
            allow,
          }),
        ),
        instances: runs.map(publicRun),
      };
    if (b.op === "stop") check(r?.source === "MCP", "仅可停止 MCP 创建的实例");
    else if (b.op === "launchProfile")
      check(
        profile?.allow &&
          db.configs.find((c) => c.id === profile.config)?.allow,
        "该实例未授权 MCP 启动",
      );
    else if (b.op === "start") check(c?.allow, "该配置未授权 MCP 启动");
    else check(b.op === "draft", "不支持的操作");
  }
  switch (b.op) {
    case "state":
      return {
        ...db,
        bindings: Object.fromEntries(
          db.configs.map((c) => [c.id, portBinding(c)]),
        ),
        runs: runs.map((r) => ({ ...publicRun(r), overrides: r.overrides })),
        mcp: path.join(root, "mcp.js"),
        node: process.execPath,
      };
    case "log":
      return r?.log || "";
    case "pick":
      return pick(b.dir);
    case "preview":
      return resolve(c, db.tools);
    case "rename": {
      check(r && !r.end, "实例已结束");
      const saved = db.profiles.find((p) => p.id === r.profileId);
      check(
        !db.profiles.some(
          (p) =>
            p.config === r.config && p !== saved && p.name === b.name.trim(),
        ),
        "已有同名实例",
      );
      r.instance = instanceName(r.config, b.name, r.id);
      if (saved) {
        saved.name = r.instance;
        save();
      }
      return publicRun(r);
    }
    case "refs":
      return refs(c.cwd);
    case "instance": {
      const p = {
        config: c.id,
        id: randomUUID(),
        name: b.name,
        port: b.port,
        mode: b.mode || "local",
        ref: b.ref,
        directory: b.directory,
        keep: !!b.keep,
        allow: !!b.allow,
        before: b.before,
        env: b.env,
        args: b.args,
      };
      check(!b.saveOnly || p.keep, "保存需要保留实例配置");
      return launch(c, p, false, b.saveOnly);
    }
    case "launchProfile":
      check(profile, "实例不存在");
      return launch(
        db.configs.find((x) => x.id === profile.config),
        profile,
        ai,
      );
    case "forget":
      check(
        profile &&
          !preparing.has(profile.config) &&
          !runs.some((x) => !x.end && x.profileId === profile.id),
        "请先停止实例",
      );
      db.profiles = db.profiles.filter((x) => x !== profile);
      save();
      return true;
    case "start":
      return launch(c, null, ai);
    case "stop":
      check(r, "找不到实例");
      await stop(r);
      return true;
    case "shutdown":
      check(!children.size && !preparing.size, "请先停止运行中的实例");
      setTimeout(() => process.exit(), 300);
      return true;
    case "delete": {
      if (c) {
        check(
          !runs.some((x) => x.config === c.id && children.has(x.id)),
          "请先停止实例",
        );
        check(
          !preparing.has(c.id) &&
            !db.profiles.some((p) => p.config === c.id || p.before === c.id),
          "请先移除关联实例或等待启动完成",
        );
        db.configs = db.configs.filter((x) => x !== c);
      } else {
        check(!db.configs.some((x) => x.tool === b.id), "仍有配置使用此工具");
        db.tools = db.tools.filter((t) => t.id !== b.id);
      }
      save();
      return true;
    }
    case "tool": {
      const { name, type, home, exe } = b.data;
      check(name && type && home && exe, "请补全工具信息");
      resolve({ tool: "validate", args: [], cwd: root, env: {} }, [
        { id: "validate", home, exe },
      ]);
      const t = db.tools.find((t) => t.id === b.id),
        id = t?.id || randomUUID();
      if (t) {
        check(!preparing.size, "服务正在准备启动");
        Object.assign(t, { name, type, home, exe });
        for (const x of db.configs) if (x.tool === id) x.allow = false;
      } else db.tools.push({ id, name, type, home, exe });
      save();
      return id;
    }
    case "draft":
    case "config": {
      const { name, app, profile, kind, tool, args, env, cwd, allow } = b.data;
      check(name && app && profile && cwd && tool, "请填写应用、环境和工具");
      const item = {
        id: ai ? randomUUID() : c?.id || randomUUID(),
        name,
        app,
        profile,
        kind,
        tool,
        args,
        env: variables(env),
        cwd,
        allow: !ai && !!allow,
        draft: ai,
      };
      resolve(item, db.tools);
      if (c && !ai) {
        check(
          !runs.some((x) => x.config === c.id && children.has(x.id)),
          "请先停止实例再修改",
        );
        check(!preparing.has(c.id), "服务正在准备启动");
        for (const p of db.profiles)
          if (p.config === c.id || p.before === c.id) p.allow = false;
        Object.assign(c, item);
      } else db.configs.push(item);
      save();
      return item.id;
    }
    default:
      throw Error("未知操作");
  }
}
const pages = {
  "/": "index.html",
  "/style.css": "style.css",
  "/ui.js": "ui.js",
  "/icons.js": "node_modules/lucide/dist/umd/lucide.min.js",
};
let url;
const server = http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  );
  try {
    check("http://" + req.headers.host === url, "非法地址");
    if (req.method === "GET" && Object.hasOwn(pages, req.url)) {
      const name = pages[req.url];
      res.setHeader(
        "Content-Type",
        (name.endsWith("js")
          ? "application/javascript"
          : name.endsWith("css")
            ? "text/css"
            : "text/html") + "; charset=utf-8",
      );
      return res.end(fs.readFileSync(path.join(root, name)));
    }
    check(req.method === "POST" && req.url === "/api", "请求错误");
    const auth = req.headers.authorization;
    check(
      auth === token || (auth === admin && req.headers.origin === url),
      "请通过启动入口重新打开工作台",
    );
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      raw += part;
      check(raw.length < 256000, "请求过大");
    }
    res.end(
      JSON.stringify({ value: await api(JSON.parse(raw), auth === token) }),
    );
  } catch (e) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: e.message }));
  }
});
function open(link) {
  const edge = path.join(
    process.env["ProgramFiles(x86)"] || "",
    "Microsoft",
    "Edge",
    "Application",
    "msedge.exe",
  );
  if (process.argv.includes("--headless")) return;
  const shell = path.join(local, "desktop", "Emerun.exe");
  if (process.platform === "win32" && fs.existsSync(shell)) {
    spawn(shell, [session], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  if (fs.existsSync(edge))
    spawn(edge, ["--app=" + link, "--window-size=1360,880"], {
      detached: true,
      stdio: "ignore",
    }).unref();
  else
    spawn("rundll32.exe", ["url.dll,FileProtocolHandler", link], {
      stdio: "ignore",
    }).unref();
}
server.on("error", (e) => {
  if (e.code === "EADDRINUSE" && fs.existsSync(session)) {
    const old = JSON.parse(fs.readFileSync(session));
    if (old.url === "http://127.0.0.1:" + e.port && old.pid) {
      process.kill(old.pid, 0);
      open(old.url + "/#" + old.admin);
      return;
    }
  }
  throw e;
});
server.listen(Number(process.env.EMERUN_PORT ?? 17681), "127.0.0.1", () => {
  url = "http://127.0.0.1:" + server.address().port;
  fs.writeFileSync(
    session,
    JSON.stringify({ url, token, admin, pid: process.pid }),
  );
  open(url + "/#" + admin);
});
