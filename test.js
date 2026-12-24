import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { root, seed, instanceConfig } from "./core.js";
test("isolated launch, MCP draft, authorization, stop and deduplication", async () => {
  const base = path.join(
    root,
    "outputs",
    new Date().toISOString().slice(0, 10) + "-启动工作台",
    "tmp",
  );
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, "test-"));
  const env = {
    ...process.env,
    EMERUN_DATA: dir,
    EMERUN_PORT: "0",
    SHOULD_NOT_INHERIT: "no",
  };
  const service = spawn(process.execPath, ["server.js", "--headless"], {
    env,
    windowsHide: true,
  });
  const client = new Client({ name: "test", version: "1" });
  let api;
  try {
    const file = path.join(dir, "session.json");
    for (let n = 0; n < 100 && !fs.existsSync(file); n++) await wait(30);
    const { url, admin } = JSON.parse(fs.readFileSync(file));
    api = async (op, params = {}) => {
      const r = await fetch(url + "/api", {
        method: "POST",
        headers: { authorization: admin, origin: url },
        body: JSON.stringify({ op, ...params }),
      });
      const obj = await r.json();
      if (obj.error) throw Error(obj.error);
      return obj.value;
    };
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["mcp.js"],
        env,
      }),
    );
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw Error(r.content[0].text);
      return JSON.parse(r.content[0].text);
    };
    await assert.rejects(call("start_config", { id: "local" }), /未授权/);
    const data = {
      ...seed.configs[0],
      env: { APP_ENV: "demo" },
      args: [
        "-e",
        "console.log(process.env.APP_ENV,process.env.SHOULD_NOT_INHERIT);setInterval(()=>{},1000)",
      ],
    };
    const id = await call("draft_config", data);
    await assert.rejects(api("start", { id }), /审核/);
    await api("config", { id, data: { ...data, allow: true } });
    const r = await call("start_config", { id });
    assert.ok(r.pid);
    assert.equal((await api("start", { id })).existing, true);
    await wait(500);
    assert.match(await api("log", { id: r.id }), /demo undefined/);
    assert.equal((await call("list_workspace")).instances[0].pid, r.pid);
    const second = await api("instance", { id, name: "联调 B" });
    assert.notEqual(r.pid, second.pid);
    assert.equal(second.instance, "联调 B");
    await assert.rejects(api("instance", { id, name: "联调 B" }), /同名/);
    const renamed = await api("rename", { id: second.id, name: "独立任务" });
    assert.equal(renamed.instance, "独立任务");
    await assert.rejects(call("stop_instance", { id: second.id }), /仅可停止/);
    assert.equal((await call("start_config", { id })).id, r.id);
    await api("stop", { id: second.id });
    await wait(250);
    assert.equal(
      (await api("state")).runs.find((x) => x.id === r.id).state,
      "running",
    );
    await call("stop_instance", { id: r.id });
    await wait(300);
    assert.equal(
      (await api("state")).runs.find((x) => x.id === r.id).state,
      "stopped",
    );
    const manual = await api("start", { id });
    await assert.rejects(call("stop_instance", { id: manual.id }), /仅可停止/);
    await api("stop", { id: manual.id });

    const cwd = path.join(dir, "fixture");
    fs.mkdirSync(cwd);
    const git = (...args) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.invalid",
          ...args,
        ],
        { cwd, windowsHide: true, encoding: "utf8" },
      ).trim();
    git("init", "-b", "main");
    const write = (v) =>
      fs.writeFileSync(
        path.join(cwd, "demo.js"),
        "console.log(" + JSON.stringify(v) + ");setInterval(()=>{},1000)",
      );
    write("v1");
    git("add", "demo.js");
    git("commit", "-m", "base");
    const baseSha = git("rev-parse", "HEAD");
    const project = await api("config", {
      data: { ...data, cwd, args: ["demo.js"], allow: true },
    });
    const save = (mode) =>
      api("instance", {
        id: project,
        name: mode,
        mode,
        ref: "refs/heads/main",
        keep: true,
        saveOnly: true,
        allow: mode === "follow",
      });
    await save("fixed");
    await save("follow");
    const [fixed, follow] = (await api("state")).profiles;
    assert.equal(fixed.pin, baseSha);
    await assert.rejects(call("start_instance", { id: fixed.id }), /未授权/);
    write("v2");
    git("commit", "-am", "next");
    const latestSha = git("rev-parse", "HEAD");
    write("dirty");
    const left = await api("launchProfile", { id: fixed.id });
    const right = await call("start_instance", { id: follow.id });
    assert.equal(left.version.head, baseSha);
    assert.equal(right.version.head, latestSha);
    assert.notEqual(left.cwd, right.cwd);
    assert.equal(git("branch", "--show-current"), "main");
    assert.match(fs.readFileSync(path.join(cwd, "demo.js"), "utf8"), /dirty/);
    await wait(400);
    assert.match(await api("log", { id: left.id }), /v1/);
    assert.match(await api("log", { id: right.id }), /v2/);
    await call("start_config", { id: project });
    write("different");
    await assert.rejects(call("start_config", { id: project }), /源码已变化/);
    git("commit", "-am", "third");
    await assert.rejects(
      call("start_instance", { id: follow.id }),
      /分支有更新/,
    );
    await api("stop", { id: right.id });
    await wait(500);
    const restarted = await call("start_instance", { id: follow.id });
    assert.equal(restarted.version.head, git("rev-parse", "HEAD"));
    assert.equal((await api("launchProfile", { id: fixed.id })).id, left.id);
  } finally {
    await client.close();
    if (api)
      for (const r of (await api("state")).runs)
        if (!r.end) await api("stop", { id: r.id }).catch(() => {});
    service.kill();
  }
});

test("per-instance ports leave the stored Java, Python and Vite configs intact", () => {
  for (const key of ["WEB_PORT", "OMNI_MODULE_PORT", "PORT"]) {
    const c = { args: [], env: { [key]: "7204" } };
    assert.equal(instanceConfig(c, 7205).env[key], "7205");
    assert.equal(c.env[key], "7204");
    assert.throws(() => instanceConfig(c, 7204));
  }
  const vite = { args: ["--port", "1002", "--strictPort"], env: {} };
  assert.deepEqual(instanceConfig(vite, 1003).args, [
    "--port",
    "1003",
    "--strictPort",
  ]);
  assert.equal(vite.args[1], "1002");
});
