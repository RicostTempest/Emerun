import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { check, local } from "./core.js";
const exec = promisify(execFile);
async function git(cwd, ...args) {
  const { stdout } = await exec(
    "git",
    ["--no-optional-locks", "-c", "core.quotepath=false", ...args],
    { cwd, windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024 },
  );
  return stdout.trimEnd();
}
async function repo(cwd) {
  return path.resolve(await git(cwd, "rev-parse", "--show-toplevel"));
}
export async function refs(cwd) {
  const raw = await git(
    cwd,
    "for-each-ref",
    "--format=%(refname)",
    "refs/heads",
    "refs/remotes",
    "refs/tags",
  );
  return raw.split("\n").filter((ref) => ref && !ref.endsWith("/HEAD"));
}
async function commit(cwd, ref) {
  check(
    /^[a-f0-9]{7,64}$/i.test(ref) ||
      /^refs\/(heads|tags|remotes)\/[^\s~^:?*[\]\\]+$/.test(ref),
    "请选择分支、标签或输入提交哈希",
  );
  return git(
    cwd,
    "rev-parse",
    "--verify",
    "--end-of-options",
    ref + "^{commit}",
  );
}
export async function target(c, p) {
  if (p.mode === "local") return c.cwd;
  if (p.mode === "directory") {
    check(path.isAbsolute(p.directory), "请填写绝对路径");
    return p.directory;
  }
  check(["fixed", "follow"].includes(p.mode), "无效的版本策略");
  if (p.mode === "follow")
    check(/^refs\/(heads|remotes)\//.test(p.ref), "只能跟随分支");
  const root = await repo(c.cwd);
  const sha = await commit(root, p.mode === "fixed" && p.pin ? p.pin : p.ref);
  if (p.mode === "fixed") p.pin = sha;
  const folder = path.join(local, "worktrees", p.id, sha.slice(0, 16));
  await fs.mkdir(path.dirname(folder), { recursive: true });
  if (!(await fs.stat(folder).catch(() => null))) {
    await git(root, "worktree", "add", "--detach", folder, sha);
  }
  check(
    (await fs.realpath(await repo(folder))) === (await fs.realpath(folder)) &&
      (await git(folder, "rev-parse", "HEAD")) === sha,
    "独立工作区版本不符",
  );
  const info = await snapshot(folder);
  check(
    info.head === sha && !info.count,
    "独立工作区有本地修改或无法验证，请检查 " + folder,
  );
  return path.join(folder, path.relative(root, c.cwd));
}
// Hash changed contents too: a modified file may change without changing its Git status.
export async function snapshot(cwd) {
  try {
    const root = await repo(cwd);
    const head = await git(root, "rev-parse", "HEAD");
    const branch = await git(root, "branch", "--show-current");
    const entries = (
      await git(
        root,
        "status",
        "--porcelain=v1",
        "-z",
        "--no-renames",
        "--untracked-files=all",
      )
    )
      .split("\0")
      .filter(Boolean)
      .sort();
    const h = createHash("sha256");
    for (const entry of entries) {
      const file = path.join(root, entry.slice(3));
      h.update(entry).update("\0");
      const st = await fs.lstat(file).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (st?.isSymbolicLink()) h.update(await fs.readlink(file));
      else if (st?.isFile()) {
        if (st.size > 32 * 1024 * 1024) h.update(st.size + ":" + st.mtimeMs);
        else h.update(await fs.readFile(file));
      } else if (st) throw Error("不支持嵌套仓库");
      h.update("\0");
    }
    return { head, branch, count: entries.length, dirty: h.digest("hex") };
  } catch {
    return {};
  }
}
export async function versionState(r) {
  const now = await snapshot(r.cwd);
  if (!now.head || !r.version.head) return "未验证";
  if (now.head !== r.version.head || now.branch !== r.version.branch)
    return "版本已变化";
  if (now.dirty !== r.version.dirty) return "源码已变化";
  if (r.version.mode === "follow") {
    try {
      if ((await commit(r.cwd, r.version.ref)) !== now.head)
        return "分支有更新";
    } catch {
      return "分支不可用";
    }
  }
  return r.version.mode === "fixed" ? "已固定" : "源码未变";
}
