const $ = (q) => document.querySelector(q);
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (x) => '<i data-lucide="' + x + '"></i>';
const btn = (a, n, i, cls = "", extra = "") =>
  '<button type="button" class="' +
  cls +
  '" data-act="' +
  a +
  '" ' +
  extra +
  ">" +
  (i ? icon(i) : "") +
  n +
  "</button>";
const draw = () => lucide.createIcons();
const [credential, watchType, watchId] = location.hash.slice(1).split(":");
const watching = watchType === "run" && /^[\w-]+$/.test(watchId);
const auth = credential || sessionStorage.keyLP;
sessionStorage.keyLP = auth;
history.replaceState(
  null,
  "",
  watching ? "/#:" + watchType + ":" + watchId : "/",
);
let db,
  page = 0,
  id = "",
  tab = 0,
  timer,
  signature = "",
  editId = "",
  loading = false;
const pages = ["运行配置", "本地工具", "实例记录"];
const labels = {
  starting: "启动中",
  running: "运行中",
  done: "已完成",
  stopping: "停止中",
  stopped: "已停止",
  failed: "执行失败",
};
const kindIcon = (x) =>
  x.kind === "构建"
    ? "package"
    : x.kind === "脚本"
      ? "terminal"
      : "square-terminal";
const live = (r) => r && !r.end;
const chosen = new Map(),
  collapsedServices = new Set();
const activeRuns = (c) => db.runs.filter((r) => r.config === c.id && live(r));
function latest(c) {
  const pool = activeRuns(c);
  return (
    pool.find((r) => r.id === chosen.get(c.id)) ||
    pool.find((r) => !r.extra) ||
    pool[0] ||
    db.runs.find((r) => r.config === c.id)
  );
}
const runLabel = (r) =>
  esc(r.instance || "默认实例") + (r.port ? " · :" + r.port : "");
function extraButton(c, compact = false) {
  if (c.draft || c.kind !== "启动") return "";
  return btn(
    "extra",
    compact ? "实例" : "新增实例",
    "plus",
    compact ? "quick-add" : "primary",
    'data-target="' + c.id + '" title="新增实例" aria-label="新增实例"',
  );
}
function serviceTree(c, selected, q) {
  const pool = activeRuns(c),
    saved = savedInstances(c),
    open = !!q || !collapsedServices.has(c.id);
  const key = 'data-id="' + c.id + '"';
  return (
    '<div class="service-tree">' +
    (pool.length || saved.length
      ? btn(
          "expand",
          "",
          "chevron-" + (open ? "down" : "right"),
          "chev",
          key + ' aria-label="展开或折叠实例" aria-expanded="' + open + '"',
        )
      : '<span class="indent"></span>') +
    btn(
      "config",
      "<span>" +
        esc(c.name) +
        "</span>" +
        (pool.length ? "<small>" + pool.length + "</small>" : dot(latest(c))),
      kindIcon(c),
      "leaf " + (selected && tab !== 3 ? "selected" : ""),
      key,
    ) +
    "</div>" +
    (open
      ? pool
          .map((r) =>
            btn(
              "choose",
              dot(r) +
                "<span>" +
                esc(r.instance || "默认实例") +
                "</span><small>" +
                (r.port ? ":" + r.port : "PID " + (r.pid || "—")) +
                "</small>",
              "",
              "branch " +
                (selected && tab === 3 && latest(c)?.id === r.id
                  ? "selected"
                  : ""),
              'data-run="' + r.id + '" title="PID ' + (r.pid || "—") + '"',
            ),
          )
          .join("") +
        saved
          .map((p) =>
            btn(
              "saved",
              dot() +
                "<span>" +
                esc(p.name) +
                "</span><small>" +
                (p.port ? ":" + p.port : "已停止") +
                "</small>",
              "",
              "branch",
              key + ' title="查看已保存实例"',
            ),
          )
          .join("")
      : "")
  );
}
const savedInstances = (c) =>
  db.profiles.filter(
    (p) =>
      p.config === c.id &&
      !db.runs.some((r) => live(r) && r.profileId === p.id),
  );
function versionLabel(v) {
  if (!v) return "";
  const name =
    v.ref?.replace(/^refs\/(heads|tags|remotes)\//, "") ||
    v.branch ||
    (v.mode === "directory" ? "指定目录" : "工作区");
  return esc(
    [
      name,
      (v.head || v.pin)?.slice(0, 8),
      v.count ? "+" + v.count + " 项修改" : "",
      v.status,
    ]
      .filter(Boolean)
      .join(" · "),
  );
}
function versionOptions(c) {
  return `<div class="source-options">
 <label class="field">代码来源<select name="mode"><option value="local">当前工作区</option><option value="directory">指定本地目录</option><option value="fixed">固定版本 · 分支 / 标签 / 提交</option><option value="follow">跟随分支 · 启动时更新</option></select></label>
 <label class="field" hidden>本地目录<div class="row"><input name="directory">${btn("pick", "", "folder-open", "", "data-key=directory data-kind=dir")}</div></label>
 <label class="field" hidden>选择本地引用<select name="revision"></select></label>
 <label class="field" hidden>提交哈希<input name="commit" placeholder="至少 7 位"></label>
 <small id="refInfo"></small>
 <details><summary>环境变量、启动参数与前置任务</summary>
 <label class="field">前置任务 · 在实例目录执行<select name="before"><option value="">无</option>${db.configs
   .filter(
     (x) => x.app === c.app && !x.draft && ["构建", "脚本"].includes(x.kind),
   )
   .map((x) => '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>")
   .join("")}</select></label>
 <label class="field">覆盖环境变量<textarea name="override" placeholder="每行 KEY=值，留空继承"></textarea></label>
 <label class="field">替换启动参数<textarea name="argv" placeholder="每行一个参数，留空继承"></textarea></label></details>
 <div class="row"><label><input type="checkbox" name="keep" checked> 保留实例配置</label><label><input type="checkbox" name="permit"> 允许 MCP 启动此实例</label></div>
 </div>`;
}
function bindVersionOptions(c) {
  const f = form.elements,
    info = $("#refInfo");
  const save = document.createElement("button");
  save.textContent = "仅保存";
  save.type = "submit";
  save.value = "save";
  form.querySelector(".primary").before(save);
  f.keep.onchange = () => {
    save.disabled = f.permit.disabled = !f.keep.checked;
    if (!f.keep.checked) f.permit.checked = false;
  };
  const toggle = (field, show) => {
    field.closest("label").hidden = !show;
    field.required = show;
  };
  f.revision.onchange = () =>
    toggle(f.commit, f.mode.value === "fixed" && f.revision.value === "manual");
  f.mode.onchange = async () => {
    const mode = f.mode.value,
      git = ["fixed", "follow"].includes(mode);
    toggle(f.directory, mode === "directory");
    toggle(f.revision, git);
    toggle(f.commit, false);
    f.revision.innerHTML = "";
    info.textContent = "";
    if (!git) return;
    info.textContent = "正在读取 Git 引用…";
    try {
      const list = await api("refs", { id: c.id });
      if (!info.isConnected || f.mode.value !== mode) return;
      for (const ref of list)
        if (mode === "fixed" || !ref.startsWith("refs/tags/"))
          f.revision.add(new Option(ref.replace("refs/", ""), ref));
      if (mode === "fixed")
        f.revision.add(new Option("输入提交哈希…", "manual"));
      info.textContent = f.revision.length
        ? "使用独立工作区，仅包含已提交文件。请使用相对路径并准备依赖。"
        : "没有可用分支";
      f.revision.onchange();
    } catch {
      info.textContent = "无法读取 Git 仓库，请检查工作目录及 Git 安装。";
    }
  };
  f.mode.onchange();
}
function overrides(text) {
  const env = {};
  for (const line of text.split("\n").filter((x) => x.trim())) {
    const i = line.indexOf("="),
      k = line.slice(0, i).trim().toUpperCase();
    if (i < 1 || Object.hasOwn(env, k)) throw Error("请检查变量格式和重复变量");
    env[k] = line.slice(i + 1);
  }
  return env;
}
function instanceList(c) {
  const pool = activeRuns(c);
  if (!pool.length && !savedInstances(c).length)
    return '<p class="muted">暂无运行中的实例。可从右上角启动服务。</p>';
  return (
    '<div class="instance-list">' +
    pool
      .map((r) => {
        const key = 'data-run="' + r.id + '"';
        return (
          '<div class="instance-row ' +
          (latest(c).id === r.id ? "selected" : "") +
          '">' +
          btn(
            "choose",
            dot(r) + esc(r.instance || "默认实例"),
            "",
            "run-name",
            key,
          ) +
          "<code>" +
          (r.port ? ":" + r.port : "—") +
          "</code><code>PID " +
          (r.pid || "—") +
          "</code><small>" +
          esc(r.source) +
          " · " +
          time(r.time) +
          "</small>" +
          btn(
            "inspectSource",
            versionLabel(r.version),
            "git-branch",
            "link version",
            key,
          ) +
          '<span class="push"></span>' +
          btn("rename", "改名", "pencil", "", key) +
          btn("watch", "查看日志", "external-link", "", key) +
          btn("stop", "停止", "square", "danger", key) +
          "</div>"
        );
      })
      .join("") +
    savedInstances(c)
      .map((p) => {
        const key = 'data-profile="' + p.id + '"';
        return (
          '<div class="instance-row">' +
          dot() +
          "<b>" +
          esc(p.name) +
          "</b><code>" +
          (p.port ? ":" + p.port : "—") +
          "</code><small>未运行</small>" +
          btn(
            "inspectSource",
            versionLabel(p),
            "git-branch",
            "link version",
            key,
          ) +
          '<span class="push"></span>' +
          btn("launchProfile", "启动", "play", "primary", key) +
          btn("forget", "移除", "trash-2", "", key) +
          "</div>"
        );
      })
      .join("") +
    "</div>"
  );
}
function instanceDialog(c, r) {
  if (!db.bindings) return toast("请先升级工作台后台");
  const binding = db.bindings[c.id],
    pool = activeRuns(c);
  let i = 1;
  while (
    savedInstances(c).some((p) => p.name === "实例 " + i) ||
    pool.some((v) => v.instance === "实例 " + i)
  )
    i++;
  let port = binding?.port || 0;
  do {
    port = port === 65535 ? 1024 : port + 1;
  } while (
    db.profiles.some((p) => p.port === port) ||
    db.configs.some((c) => db.bindings[c.id]?.port === port) ||
    db.runs.some((v) => live(v) && v.port === port)
  );
  const field =
    '<label class="field">实例名称<input maxlength="48" name="name" required value="' +
    esc(r?.instance || "实例 " + i) +
    '"></label>';
  const portField = binding
    ? '<label class="field">本次端口 · ' +
      esc(binding.key) +
      '<input required type="number" min="1" max="65535" name="port" value="' +
      port +
      '"></label><p>原配置端口 ' +
      binding.port +
      " 保持不变。默认继承服务配置。</p>"
    : "<p>未识别到显式端口。将按相同参数启动，请确认程序允许并行运行。</p>";
  show(
    (r ? "修改实例名称" : "新增实例") + " · " + esc(c.name),
    r
      ? field
      : '<div class="instance-fields">' +
        field +
        portField +
        versionOptions(c) +
        "</div>",
    r ? "保存" : "启动实例",
    async (data, submitter) => {
      const button = form.querySelector(".primary");
      if (button.disabled) return;
      button.disabled = true;
      try {
        const result = r
          ? await api("rename", { id: r.id, name: data.name })
          : await api("instance", {
              id: c.id,
              name: data.name,
              keep: !!data.keep,
              saveOnly: submitter?.value === "save",
              allow: !!data.permit,
              mode: data.mode,
              ref: ["fixed", "follow"].includes(data.mode)
                ? data.revision === "manual"
                  ? data.commit.trim()
                  : data.revision
                : undefined,
              directory: data.directory,
              before: data.before,
              env: overrides(data.override),
              args: data.argv.trim() ? data.argv.split("\n") : undefined,
              port: binding ? Number(data.port) : null,
            });
        if (result.saved) {
          overview = false;
          tab = 3;
          id = c.id;
          return;
        }
        chosen.set(c.id, result.id);
        collapsedServices.delete(c.id);
        id = c.id;
        tab = overview ? 0 : 3;
      } finally {
        button.disabled = false;
      }
    },
  );
  if (!r) bindVersionOptions(c);
}
const dot = (r) => '<span class="dot ' + (r?.state || "") + '"></span>';
const status = (r) => dot(r) + " " + (labels[r?.state] || "未运行");
const rows = () => [db.configs, db.tools, db.runs][page];
const current = () => rows().find((x) => x.id === id);
const tool = (x) => db.tools.find((t) => t.id === x.tool);
const time = (t) => new Date(t).toLocaleString("zh-CN", { hour12: false });
const command = (x) =>
  [tool(x)?.exe, ...x.args]
    .map((a) =>
      /\s|"/.test(a) || !a ? '"' + a.replaceAll('"', '\\"') + '"' : a,
    )
    .join(" ");
function toast(s) {
  clearTimeout(timer);
  $("#toast").textContent = s;
  $("#toast").hidden = false;
  timer = setTimeout(() => ($("#toast").hidden = true), 3500);
}
async function api(op, params = {}) {
  const res = await fetch("/api", {
    method: "POST",
    headers: { authorization: auth },
    body: JSON.stringify({ op, ...params }),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error);
  return result.value;
}
function list() {
  const matches = rows().filter((x) =>
    [x.app, x.name, x.profile, x.type, x.pid, x.instance, x.port]
      .join(" ")
      .toLowerCase()
      .includes($("#query").value.toLowerCase()),
  );
  const groups = Object.groupBy(matches, (x) =>
    page === 1 ? x.type : page === 2 ? "最近执行" : x.app,
  );
  $("#list").innerHTML =
    Object.entries(groups)
      .map(
        ([k, arr]) =>
          '<div class="group">' +
          icon(page === 0 ? "folder" : "layers") +
          esc(k) +
          '<span class="push"></span>' +
          arr.length +
          "</div>" +
          arr
            .map((x) => {
              const r = page === 2 ? x : latest(x);
              const meta =
                page === 0
                  ? x.profile + "  ·  " + (x.draft ? "MCP 待审核" : x.kind)
                  : page === 1
                    ? x.exe.split(/[\\/]/).pop()
                    : (x.instance || "") +
                      " · PID " +
                      (x.pid || "—") +
                      " · " +
                      time(x.time);
              return btn(
                "select",
                '<span class="push"><b>' +
                  esc(x.name) +
                  "</b><small>" +
                  esc(meta) +
                  "</small></span>" +
                  (page === 1 ? "" : dot(r)),
                page === 1 ? "box" : page === 2 ? "history" : kindIcon(x),
                "item " + (id === x.id ? "active" : ""),
                'data-id="' + x.id + '"',
              );
            })
            .join(""),
      )
      .join("") || '<p class="empty">暂无匹配项</p>';
}
const tile = (k, v, full = false) =>
  '<div class="tile ' +
  (full ? "full" : "") +
  '"><small>' +
  k +
  "</small>" +
  esc(v) +
  "</div>";
const table = (heads, body) =>
  "<table><tr>" +
  heads.map((h) => "<th>" + h + "</th>").join("") +
  "</tr>" +
  body +
  "</table>";
let project = localStorage.getItem("selectedProject") || "",
  overview = true;
const folded = new Set(
  JSON.parse(localStorage.getItem("foldedProjects") || "[]"),
);
const members = () => db.configs.filter((c) => c.app === project);
function projectTree() {
  const groups = Object.entries(Object.groupBy(db.configs, (c) => c.app));
  const q = $("#projectsQuery").value.trim().toLowerCase();
  $("#projectCount").textContent = groups.length;
  $("#tree").innerHTML =
    groups
      .map(([name, configs]) => {
        const items = orderedCards(configs).filter((c) =>
          [
            name,
            c.name,
            c.profile,
            ...savedInstances(c).map((p) => p.name + " " + p.port),
            ...activeRuns(c).map(
              (r) => r.instance + " " + r.pid + " " + r.port,
            ),
          ]
            .join(" ")
            .toLowerCase()
            .includes(q),
        );
        if (!items.length) return "";
        const selected = !page && name === project;
        const open = !folded.has(name) || !!q;
        const key = 'data-id="' + configs[0].id + '"';
        const n = configs.filter((c) => live(latest(c))).length;
        return (
          '<div class="folder ' +
          (selected ? "chosen" : "") +
          '">' +
          btn(
            "fold",
            "",
            open ? "chevron-down" : "chevron-right",
            "chev",
            key +
              ' aria-expanded="' +
              open +
              '" aria-label="折叠或展开 ' +
              esc(name) +
              '"',
          ) +
          btn(
            "project",
            "<span>" +
              esc(name) +
              "</span><small>" +
              (n ? n + " / " : "") +
              configs.length +
              "</small>",
            open ? "folder-open" : "folder",
            "folder-name",
            key,
          ) +
          "</div>" +
          (open
            ? items
                .map((c) =>
                  serviceTree(c, selected && !overview && id === c.id, q),
                )
                .join("")
            : "")
        );
      })
      .join("") || '<p class="muted">没有匹配的项目</p>';
}
function levelPicker(key, selected = "") {
  return (
    '<select id="' +
    key +
    '" class="level-picker" aria-label="日志级别">' +
    ["", "ERROR", "WARN", "INFO", "DEBUG", "TRACE", "SQL"]
      .map(
        (v) =>
          '<option value="' +
          v +
          '" ' +
          (v === selected ? "selected" : "") +
          ">" +
          (v || "全部级别") +
          "</option>",
      )
      .join("") +
    "</select>"
  );
}
function logSource(config, selected) {
  const pool = activeRuns(config);
  const name =
    '<span class="log-service" title="' +
    esc(config.name) +
    '">' +
    esc(config.name) +
    "</span>";
  if (!pool.length)
    return (
      name +
      (selected ? "<small>最近一次 · " + runLabel(selected) + "</small>" : "")
    );
  const options = pool
    .map(
      (run) =>
        '<option value="' +
        esc(run.id) +
        '"' +
        (run.id === selected.id ? " selected" : "") +
        ">" +
        '<span class="instance-name">' +
        esc(run.instance || "默认实例") +
        "</span>" +
        '<span class="instance-meta">' +
        (run.port ? ":" + run.port : "") +
        '<span class="instance-pid"> PID ' +
        (run.pid || "—") +
        "</span></span>" +
        "</option>",
    )
    .join("");
  return (
    name +
    '<select id="logInstance" aria-label="切换日志实例" title="切换日志实例 · ' +
    runLabel(selected) +
    " · PID " +
    (selected.pid || "—") +
    '">' +
    '<button type="button"><selectedcontent></selectedcontent></button>' +
    options +
    "</select>"
  );
}
const positions = new Map();
const orderKey = (name) => "emerun.cardOrder." + name;
function orderedCards(configs) {
  if (!configs.length) return configs;
  const ids = JSON.parse(
    localStorage.getItem(orderKey(configs[0].app)) || "[]",
  );
  const rank = new Map(ids.map((v, i) => [v, i]));
  return [...configs].sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
  );
}
let railObserver;
function setupRail() {
  const rail = $(".rail"),
    track = $(".cards"),
    prev = $("#prevCard"),
    next = $("#nextCard");
  const name = project;
  const cards = () => Array.from(track.children);
  let step = 1,
    limit = 0,
    drag = null,
    lastMove = 0;
  function update() {
    const at = Math.round(track.scrollLeft / step);
    prev.disabled = at <= 0;
    next.disabled = at >= limit;
    if (limit > 0) positions.set(name, track.children[at]?.dataset.config);
  }
  function jump(at) {
    track.scrollLeft = Math.min(limit, Math.max(0, at)) * step;
    update();
  }
  function layout() {
    const width = rail.clientWidth;
    const gap = parseFloat(getComputedStyle(track).columnGap);
    const count = track.children.length;
    const fit = (w) => Math.max(1, Math.floor((w + gap) / (306 + gap)));
    const overflow = count > fit(width);
    prev.hidden = next.hidden = !overflow;
    const n = Math.min(count, fit(track.clientWidth - 4));
    limit = count - n;
    step = (track.clientWidth - 4 + gap) / n;
    track.style.gridAutoColumns = step - gap + "px";
    const anchor = positions.get(name);
    const index = cards().findIndex(
      (el) => el.dataset.config === (anchor || id),
    );
    jump(anchor ? index : index - n + 1);
  }
  prev.onclick = () => jump(Math.round(track.scrollLeft / step) - 1);
  next.onclick = () => jump(Math.round(track.scrollLeft / step) + 1);
  track.onscroll = update;
  function reorder(source, target) {
    const nodes = cards(),
      from = nodes.indexOf(source),
      to = nodes.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    track.insertBefore(source, from < to ? target.nextSibling : target);
    localStorage.setItem(
      orderKey(name),
      JSON.stringify(cards().map((el) => el.dataset.config)),
    );
    source.querySelector(".grip").focus({ preventScroll: true });
    const start = Math.round(track.scrollLeft / step);
    jump(to < start ? to : Math.max(start, to - (nodes.length - limit) + 1));
    projectTree();
    draw();
  }
  track.onkeydown = (e) => {
    if (
      !e.target.closest(".grip") ||
      !["ArrowLeft", "ArrowRight"].includes(e.key)
    )
      return;
    e.preventDefault();
    const card = e.target.closest(".service");
    reorder(
      card,
      e.key === "ArrowLeft"
        ? card.previousElementSibling
        : card.nextElementSibling,
    );
  };
  function clear() {
    for (const node of cards())
      node.classList.remove("dragging", "drop-before", "drop-after");
    drag = null;
  }
  track.ondragstart = (e) => {
    if (!e.target.closest(".grip")) return;
    drag = e.target.closest(".service");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", drag.dataset.config);
    drag.classList.add("dragging");
  };
  rail.ondragover = (e) => {
    if (!drag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = track.getBoundingClientRect();
    const direction =
      e.clientX < rect.left + 24 ? -1 : e.clientX > rect.right - 24 ? 1 : 0;
    if (direction && Date.now() - lastMove > 450) {
      jump(Math.round(track.scrollLeft / step) + direction);
      lastMove = Date.now();
    }
    const dest = e.target.closest(".service");
    for (const node of cards())
      node.classList.remove("drop-before", "drop-after");
    if (dest && dest !== drag)
      dest.classList.add(
        cards().indexOf(dest) < cards().indexOf(drag)
          ? "drop-before"
          : "drop-after",
      );
  };
  rail.ondrop = (e) => {
    if (!drag) return;
    e.preventDefault();
    const dest =
      e.target.closest(".service") ||
      document
        .elementFromPoint(
          Math.min(
            track.getBoundingClientRect().right - 12,
            Math.max(track.getBoundingClientRect().left + 12, e.clientX),
          ),
          e.clientY,
        )
        ?.closest(".service");
    reorder(drag, dest);
    clear();
  };
  track.ondragend = clear;
  layout();
  railObserver = new ResizeObserver(layout);
  railObserver.observe(rail);
}
function projectView(detail) {
  const configs = orderedCards(members()),
    r = latest(current());
  const cards = configs
    .map((c) => {
      const run = latest(c),
        active = live(run);
      const port =
        run?.port ||
        db.bindings?.[c.id]?.port ||
        c.env.WEB_PORT ||
        c.env.OMNI_MODULE_PORT ||
        c.env.PORT ||
        (c.args.includes("--port") ? c.args[c.args.indexOf("--port") + 1] : "");
      const key = 'data-target="' + c.id + '"';
      const action = active
        ? btn("stop", "停止", "square", "danger", key)
        : c.draft
          ? btn("edit", "审核", "check", "primary", key)
          : btn(
              "start",
              c.kind === "启动" ? "启动" : c.kind === "构建" ? "构建" : "执行",
              "play",
              "primary",
              key,
            );
      return (
        '<div class="service ' +
        (id === c.id ? "focused" : "") +
        '" data-config="' +
        esc(c.id) +
        '">' +
        '<div class="row"><button type="button" class="grip" draggable="true" title="拖动排序，或聚焦后按左右键移动" aria-label="调整 ' +
        esc(c.name) +
        ' 的顺序">' +
        icon("grip-vertical") +
        '</button><span class="service-icon">' +
        icon(kindIcon(c)) +
        "</span>" +
        btn(
          "config",
          esc(c.name),
          "",
          "card-name",
          'data-id="' + c.id + '" title="配置详情"',
        ) +
        '<small class="run-status">' +
        (c.draft
          ? "待审核"
          : active
            ? btn(
                "instances",
                dot(run) + activeRuns(c).length + " 实例",
                "",
                "instance-link",
                key,
              )
            : status(run)) +
        "</small></div>" +
        '<div class="runtime">' +
        esc(tool(c)?.name) +
        " · " +
        esc(c.profile) +
        (active && run.version?.head
          ? ' · <span title="' +
            versionLabel(run.version) +
            '">' +
            esc(run.version.head.slice(0, 8)) +
            " " +
            esc(run.version.status) +
            "</span>"
          : "") +
        '</div><div class="metrics"><span>端口 <b>' +
        esc(port || "—") +
        "</b></span><span>PID <b>" +
        esc(active ? run.pid : "—") +
        "</b></span></div>" +
        '<div class="actions">' +
        action +
        extraButton(c, true) +
        btn("stream", "日志", "terminal", id === c.id ? "selected" : "", key) +
        '<span class="push"></span>' +
        btn(
          "watch",
          "",
          "external-link",
          "mini",
          key + ' title="打开日志窗口" aria-label="打开日志窗口"',
        ) +
        btn(
          "edit",
          "",
          "pencil",
          "mini",
          key + ' title="编辑配置" aria-label="编辑配置"',
        ) +
        "</div></div>"
      );
    })
    .join("");
  detail.innerHTML =
    '<div class="rail"><button id="prevCard" aria-label="向左翻看" title="向左翻看">' +
    icon("chevron-left") +
    '</button><div class="cards">' +
    cards +
    '</div><button id="nextCard" aria-label="向右翻看" title="向右翻看">' +
    icon("chevron-right") +
    '</button></div><div class="row log-head"><b>运行日志</b><span class="sep"></span>' +
    logSource(current(), r) +
    '<span class="push"></span>' +
    logTools() +
    btn("watch", "日志窗口", "external-link", "link") +
    '</div><div class="terminal"><pre id="log"></pre></div>';
  setupRail();
  const picker = $("#logInstance");
  if (picker)
    picker.onchange = () => {
      const next = activeRuns(current()).find((run) => run.id === picker.value);
      if (!next || next.id === r.id) return;
      chosen.set(id, next.id);
      const scroll = detail.scrollTop;
      render();
      detail.scrollTop = scroll;
      $("#logInstance")?.focus({ preventScroll: true });
    };
  draw();
  updateLog(r);
}
function render() {
  railObserver?.disconnect();
  projectTree();
  $("#nav").innerHTML =
    btn("mcp", "MCP 接入", "unplug") +
    [1, 2]
      .map((i) =>
        btn(
          "page",
          pages[i],
          i === 1 ? "blocks" : "history",
          page === i ? "active" : "",
          'data-page="' + i + '"',
        ),
      )
      .join("");
  $("section").hidden = !page;
  $("#title").textContent = page ? pages[page] : project || "项目空间";
  if (!page && !overview && current())
    $("#title").innerHTML =
      btn(
        "project",
        esc(project),
        "arrow-left",
        "back",
        'data-id="' + id + '"',
      ) + " / 配置详情";
  $("#count").innerHTML =
    dot({ state: "running" }) +
    " " +
    db.runs.filter(live).length +
    " 个活跃实例";
  contextualActions(current());
  if (page) list();
  const x = current(),
    detail = $("#detail");
  if (!x) {
    detail.innerHTML =
      '<div class="empty">' +
      icon("inbox") +
      (page === 2 ? "本次会话还没有执行记录" : "从右上角添加第一项") +
      "</div>";
    draw();
    return;
  }
  const r = page === 2 ? x : latest(x);
  if (!page && overview) return projectView(detail);

  let html =
    '<div class="row hero"><span class="big">' +
    icon(page === 1 ? "box" : page === 2 ? "history" : kindIcon(x)) +
    '</span><div class="push"><h1>' +
    esc(x.name) +
    "</h1><small>" +
    esc(page === 1 ? x.type : x.app + "  /  " + x.profile) +
    "</small></div>";
  if (page !== 2) html += btn("delete", "", "trash-2", "", "title=删除");
  if (!page)
    html +=
      (live(r)
        ? btn(
            "instances",
            runLabel(r),
            "layers",
            "",
            'data-target="' + x.id + '"',
          )
        : "") + status(r);
  html += "</div>";
  if (page === 1) {
    html +=
      '<h3>工具位置</h3><div class="grid">' +
      tile("安装目录", x.home, true) +
      tile("执行文件", x.exe, true) +
      "</div><h3>关联配置</h3>" +
      db.configs
        .filter((c) => c.tool === id)
        .map((c) =>
          btn(
            "goto",
            esc(c.app + " / " + c.name),
            "arrow-up-right",
            "link",
            'data-id="' + c.id + '"',
          ),
        )
        .join("");
  } else {
    if (page === 0) {
      html +=
        '<div class="tabs">' +
        [
          ["执行概览", "layout-dashboard"],
          ["环境变量", "braces"],
          ["运行记录", "history"],
          ["实例列表", "layers"],
        ]
          .map(([label, glyph], i) =>
            btn(
              "tab",
              label +
                (i === 3
                  ? '<span class="tab-count">' +
                    (activeRuns(x).length + savedInstances(x).length) +
                    "</span>"
                  : ""),
              glyph,
              tab === i ? "active" : "",
              'data-tab="' + i + '" aria-pressed="' + (tab === i) + '"',
            ),
          )
          .join("") +
        "</div>";
      if (tab === 3) html += instanceList(x);
      if (tab < 2 && r?.extra)
        html +=
          '<p class="muted">以下为默认配置。当前实例 ' +
          runLabel(r) +
          (r.port ? " 使用独立端口，未改写默认配置。" : " 沿用原配置。") +
          "</p>";
      if (!tab) {
        html +=
          '<div class="grid">' +
          tile("执行工具", tool(x)?.name) +
          tile("工作目录", x.cwd) +
          '</div><h3 class="row">执行命令<span class="push"></span>' +
          btn("copy", "复制", "copy", "link") +
          '</h3><div class="cmd">' +
          icon("terminal") +
          "<code>" +
          esc(command(x)) +
          '</code></div><div class="row"><h3>环境变量</h3><span class="push"></span><small>MCP · ' +
          (x.allow ? "已授权启动" : "未授权") +
          "</small></div>";
      }
      if (tab < 2) {
        const entries = Object.entries(x.env);
        html += table(
          ["变量名", "值", "来源"],
          entries
            .map(
              ([k, v]) =>
                "<tr><td><code>" +
                esc(k) +
                "</code></td><td><code>" +
                esc(
                  /secret|password|token|key|credential/i.test(k)
                    ? "••••••"
                    : v,
                ) +
                "</code></td><td>当前配置</td></tr>",
            )
            .join("") || '<tr><td colspan="3">未设置自定义变量</td></tr>',
        );
        if (tab === 1)
          html +=
            '<p class="muted">仅继承必要系统变量。PATH 默认包含工具目录和系统目录。配置中的同名变量优先。</p>' +
            btn("preview", "查看合并后的环境", "scan-eye");
      } else if (tab === 2) {
        const history = db.runs.filter((v) => v.config === id);
        html +=
          history
            .map((v) =>
              btn(
                "history",
                status(v) +
                  " · " +
                  runLabel(v) +
                  " · " +
                  time(v.time) +
                  " · " +
                  v.source +
                  " · PID " +
                  (v.pid || "—"),
                "",
                "item",
                'data-id="' + v.id + '"',
              ),
            )
            .join("") || '<p class="muted">此配置暂无运行记录</p>';
      }
    } else
      html +=
        '<h3>执行信息</h3><div class="grid">' +
        tile("实例名称", r.instance || "默认实例") +
        tile("本次端口", r.port || "—") +
        tile("来源", r.source) +
        tile("开始时间", time(r.time)) +
        tile("执行文件", r.exe, true) +
        tile("工作目录", r.cwd, true) +
        tile("实例 ID", r.id, true) +
        tile("启动时的源码", r.version?.head || "未验证", true) +
        tile("配置变量名", r.keys.join(", ") || "无", true) +
        "</div>";
  }
  detail.innerHTML = html;
  draw();
}
async function updateLog(r) {
  const node = $("#log");
  if (!node) return;
  const log = r ? await api("log", { id: r.id }) : "";
  const msg = r
    ? "[" +
      time(r.time) +
      "] " +
      labels[r.state] +
      (r.code != null ? " · 退出码 " + r.code : "") +
      "\n" +
      log
    : "尚未执行。启动后，标准输出和错误信息会显示在这里。";
  if (node !== $("#log")) return;
  paintMain(node, msg);
}
async function refresh(force = true) {
  const result = await api("state");
  const s = JSON.stringify(result);
  db = result;
  if (!page) {
    const selected =
      current() ||
      members()[0] ||
      db.configs.find((c) => live(latest(c))) ||
      db.configs[0];
    project = selected?.app || "";
    localStorage.setItem("selectedProject", project);
    if (!current())
      id = (members().find((c) => live(latest(c))) || selected)?.id || "";
  } else if (!current()) id = rows()[0]?.id || "";
  if (force || signature !== s) {
    signature = s;
    render();
  } else if (!page && overview && current()) await updateLog(latest(current()));
}
const form = $("#form"),
  modal = $("dialog");
function show(title, body, submit, action) {
  form.innerHTML =
    "<h1>" +
    title +
    "</h1>" +
    body +
    '<p id="error"></p><footer>' +
    btn("close", submit ? "取消" : "关闭") +
    (submit ? '<button class="primary">' + submit + "</button>" : "") +
    "</footer>";
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await action(Object.fromEntries(new FormData(form)), e.submitter);
      modal.close();
      await refresh();
    } catch (e) {
      $("#error").textContent = e.message;
    }
  };
  modal.showModal();
  draw();
}
function edit(x = {}) {
  editId = x.id;
  const field = (k, n, v = "", pick = "") =>
    '<label class="' +
    (pick ? "full" : "") +
    '">' +
    n +
    '<div class="row"><input required name="' +
    k +
    '" value="' +
    esc(v) +
    '">' +
    (pick
      ? btn(
          "pick",
          "",
          "folder-open",
          "",
          'data-key="' + k + '" data-kind="' + pick + '" title="浏览"',
        )
      : "") +
    "</div></label>";
  const select = (k, n, list, v) =>
    "<label>" +
    n +
    '<select required name="' +
    k +
    '">' +
    list
      .map(
        ([key, s]) =>
          '<option value="' +
          esc(key) +
          '" ' +
          (key === v ? "selected" : "") +
          ">" +
          esc(s) +
          "</option>",
      )
      .join("") +
    "</select></label>";
  const area = (k, n, v) =>
    '<label class="full">' +
    n +
    '<textarea spellcheck="false" name="' +
    k +
    '">' +
    esc(v) +
    "</textarea></label>";
  const tools = page === 1;
  if (!tools && !db.tools.length) return toast("请先添加本地工具");
  const body = tools
    ? field("name", "工具名称", x.name) +
      field("type", "类型（自定义）", x.type) +
      field("exe", "执行文件", x.exe, "file") +
      field("home", "安装目录", x.home, "dir") +
      '<small class="full">修改工具后，关联配置需重新授权 MCP。</small>'
    : field("app", "项目", x.app) +
      field("name", "配置名称", x.name) +
      field("profile", "环境名称（仅作标识）", x.profile ?? "local") +
      select(
        "kind",
        "用途",
        ["启动", "构建", "脚本"].map((k) => [k, k]),
        x.kind,
      ) +
      select(
        "tool",
        "本地工具",
        db.tools.map((t) => [t.id, t.name]),
        x.tool,
      ) +
      field("cwd", "工作目录", x.cwd, "dir") +
      area(
        "args",
        "启动参数 · 每行一个，含空格的路径无需加引号",
        (x.args || []).join("\n"),
      ) +
      area(
        "env",
        "环境变量 · 每行 KEY=值，本地明文保存，请勿填写密钥",
        Object.entries(x.env || {})
          .map(([k, v]) => k + "=" + v)
          .join("\n"),
      ) +
      '<div class="full"><label><input type="checkbox" name="allow" ' +
      (x.allow ? "checked" : "") +
      "> 允许已连接的 MCP 客户端按此配置执行</label></div>";
  show(
    (x.draft ? "审核" : editId ? "编辑" : "新建") + (tools ? "工具" : "配置"),
    '<div class="grid">' + body + "</div>",
    "保存",
    async (data) => {
      if (!tools) {
        data.args = data.args === "" ? [] : data.args.split("\n");
        const pairs = data.env
          .split("\n")
          .filter((s) => s.trim())
          .map((s) => {
            const p = s.indexOf("=");
            if (p < 1) throw Error("变量应为 KEY=值");
            return [s.slice(0, p).trim(), s.slice(p + 1)];
          });
        data.env = Object.fromEntries(pairs);
        if (pairs.length !== Object.keys(data.env).length)
          throw Error("变量名重复");
        data.allow = !!data.allow;
      }
      id = await api(tools ? "tool" : "config", { data, id: editId });
      tab = 0;
      $("#query").value = "";
    },
  );
}
document.onclick = async (e) => {
  const el = e.target.closest("button[data-act]");
  if (!el || loading) return;
  const d = el.dataset,
    x = d.target ? rows().find((c) => c.id === d.target) : current();
  try {
    loading = true;
    switch (d.act) {
      case "fold": {
        const name = db.configs.find((c) => c.id === d.id).app;
        if ($("#projectsQuery").value) $("#projectsQuery").value = "";
        if (folded.has(name)) folded.delete(name);
        else folded.add(name);
        localStorage.setItem("foldedProjects", JSON.stringify([...folded]));
        projectTree();
        draw();
        return;
      }
      case "project":
      case "config": {
        page = 0;
        tab = 0;
        project = db.configs.find((c) => c.id === d.id).app;
        overview = d.act === "project";
        id = overview
          ? (members().find((c) => live(latest(c))) || members()[0]).id
          : d.id;
        break;
      }
      case "stream":
        id = x.id;
        break;
      case "batch":
        return batchDialog();
      case "saved":
        page = 0;
        overview = false;
        tab = 3;
        id = d.id;
        project = current().app;
        break;
      case "expand":
        if (collapsedServices.has(d.id)) collapsedServices.delete(d.id);
        else collapsedServices.add(d.id);
        projectTree();
        draw();
        return;
      case "inspectSource": {
        const r = db.runs.find((r) => r.id === d.run),
          p = db.profiles.find((p) => p.id === (r?.profileId || d.profile));
        const v = r?.version || p,
          over = r?.overrides || p;
        const source = {
          fixed: "固定版本",
          follow: "跟随分支",
          local: "当前工作区",
          directory: "指定目录",
        };
        return show(
          "实例来源 · " + esc(r?.instance || p.name),
          '<div class="grid">' +
            tile("版本策略", source[v.mode]) +
            tile("引用", v.ref || v.branch || "—") +
            tile("提交", v.head || v.pin || "启动时读取", true) +
            tile(
              "工作目录",
              r?.cwd ||
                (p.mode === "directory"
                  ? p.directory
                  : p.mode === "local"
                    ? x.cwd
                    : "启动时选择独立工作区"),
              true,
            ) +
            tile(
              "前置任务",
              db.configs.find((c) => c.id === over?.before)?.name || "无",
            ) +
            tile(
              "MCP",
              p
                ? p.allow && x.allow
                  ? "已授权"
                  : "未授权"
                : r.extra
                  ? "临时实例"
                  : x.allow
                    ? "已授权"
                    : "未授权",
            ) +
            tile(
              "覆盖变量名",
              Object.keys(over?.env || {}).join(", ") || "无",
              true,
            ) +
            tile("启动参数", over?.args?.join(" ") || "继承服务配置", true) +
            "</div>",
        );
      }
      case "forget":
        return show(
          "移除实例配置",
          "保留工作目录和本次会话的运行记录。",
          "移除",
          () => api("forget", { id: d.profile }),
        );
      case "launchProfile": {
        const run = await api("launchProfile", { id: d.profile });
        chosen.set(run.config, run.id);
        collapsedServices.delete(run.config);
        break;
      }
      case "extra":
        return instanceDialog(x);
      case "rename":
        return instanceDialog(
          x,
          db.runs.find((v) => v.id === d.run),
        );
      case "choose":
      case "instances": {
        const r = d.run ? db.runs.find((v) => v.id === d.run) : latest(x);
        if (!live(r)) return toast("实例已结束");
        page = 0;
        overview = false;
        tab = 3;
        id = r.config;
        chosen.set(id, r.id);
        collapsedServices.delete(id);
        break;
      }
      case "watch": {
        const selected = d.run || (page === 2 ? x.id : latest(x)?.id);
        if (!selected) return toast("请先启动服务，再查看实例日志");
        return logHub.open(selected);
      }
      case "close":
        return modal.close();
      case "page":
        page = page === Number(d.page) ? 0 : Number(d.page);
        overview = true;
        id = "";
        tab = 0;
        $("#query").value = "";
        break;
      case "select":
      case "goto":
      case "history":
        if (d.act !== "select") {
          page = d.act === "goto" ? 0 : 2;
          overview = false;
          $("#query").value = "";
        }
        id = d.id;
        tab = 0;
        break;
      case "tab":
        tab = Number(d.tab);
        break;
      case "add":
        return edit(page ? {} : { app: project });
      case "edit":
        return edit(x);
      case "pick": {
        const path = await api("pick", { dir: d.kind === "dir" });
        if (path) {
          form.elements[d.key].value = path;
          if (d.key === "exe" && !form.elements.home.value)
            form.elements.home.value = path.slice(0, path.lastIndexOf("\\"));
        }
        return;
      }
      case "delete":
        return show(
          "删除" + (page ? "工具" : "配置"),
          "确认删除「" + esc(x.name) + "」？不会删除本地文件。",
          "删除",
          () => api("delete", { id: x.id }),
        );
      case "start": {
        const r = await api("start", { id: x.id });
        id = x.id;
        chosen.set(id, r.id);
        tab = 0;
        toast(r.existing ? "已存在运行实例" : "已提交执行请求");
        break;
      }
      case "stop": {
        const r = d.run
          ? db.runs.find((v) => v.id === d.run)
          : page === 2
            ? x
            : latest(x);
        return show(
          "停止实例",
          "将强制停止 " + runLabel(r) + " · PID " + r.pid + " 及其子进程。",
          "停止",
          () => api("stop", { id: r.id }),
        );
      }
      case "preview": {
        const result = await api("preview", { id });
        return show(
          "执行环境预览",
          "<p>执行文件 · " +
            esc(result.exe) +
            "</p>" +
            table(
              ["变量", "生效值", "来源"],
              Object.entries(result.env)
                .map(
                  ([k, v]) =>
                    "<tr><td>" +
                    esc(k) +
                    "</td><td>" +
                    esc(
                      /secret|password|token|key|credential/i.test(k)
                        ? "••••••"
                        : v,
                    ) +
                    "</td><td>" +
                    (Object.hasOwn(x.env, k)
                      ? "配置"
                      : k === "PATH"
                        ? "工具"
                        : "系统") +
                    "</td></tr>",
                )
                .join(""),
            ),
        );
      }
      case "copy":
        await navigator.clipboard.writeText(command(x));
        return toast("已复制命令");
      case "mcp":
        return show(
          "MCP 接入",
          '<p>在客户端添加本地 stdio 服务，使用以下 JSON 配置。工作台后台服务需保持运行。</p><pre class="cmd">' +
            esc(
              JSON.stringify(
                {
                  mcpServers: {
                    emerun: { command: db.node, args: [db.mcp] },
                  },
                },
                null,
                2,
              ),
            ) +
            "</pre><p>可查询配置和实例、提交草稿、启动已授权配置，以及停止 MCP 创建的实例。请先审阅草稿再保存。</p>",
        );
      case "exit":
        return show(
          "退出本地服务",
          "关闭窗口会保留服务。退出服务将清空本次实例记录。",
          "退出",
          async () => {
            await api("shutdown");
            clearInterval(poll);
            modal.close();
            document.body.innerHTML =
              '<div class="empty">服务已退出，可以关闭窗口。</div>';
            if (nativeHost) nativeHost.postMessage("close");
            else window.close();
          },
        );
    }
    await refresh();
  } catch (e) {
    if (modal.open) $("#error").textContent = e.message;
    else toast(e.message);
  } finally {
    loading = false;
  }
};
$("#projectsQuery").oninput = () => {
  projectTree();
  draw();
};
$("#query").oninput = () => {
  list();
  draw();
};
let poll;

// Snapshot of the 13 active Grep Console whole-line rules. Later matches
// replace the foreground, preserve emphasis and respect EXIT.
const grepRules = [
  [/\bINFO\b/, "info"],
  [/\bWARN(?:ING)?\b/, "warn"],
  [/\b(?:ERROR|FATAL)\b/, "error", true, true],
  [/\bDEBUG\b/, "debug"],
  [/\bTRACE\b/, "trace"],
  [/Exception|Traceback \(most recent call last\)/, "exception", true],
  [/Preparing/, "prepare", false, true],
  [/Parameters/, "params"],
  [/Total/, "total"],
  [/DELETE FROM/i, "delete", true, true],
  [/INSERT INTO/i, "insert", true, true],
  [/UPDATE.*SET/i, "update", true, true],
  [/SELECT.*FROM/i, "select", true, true, true],
];
function cleanLog(raw) {
  return raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\r\n?/g, "\n");
}
function lineStyle(line) {
  let color = "",
    bold = false,
    italic = false;
  // Avoid repeatedly scanning very long payloads for SQL suffixes.
  const text = line.slice(0, 8192);
  for (const [pattern, style, strong, stop, slant] of grepRules) {
    if (!pattern.test(text)) continue;
    color = "log-" + style;
    bold ||= !!strong;
    italic ||= !!slant;
    if (stop) break;
  }
  return color + (bold ? " log-bold" : "") + (italic ? " log-italic" : "");
}
function paintLines(node, lines) {
  const fragment = document.createDocumentFragment();
  lines.forEach((line, i) => {
    const span = document.createElement("span");
    span.className = lineStyle(line);
    span.textContent = line + (i < lines.length - 1 ? "\n" : "");
    fragment.append(span);
  });
  node.replaceChildren(fragment);
}

// One owner for every run. Native frames and browser popups share this routing.
function createLogHub() {
  const groups = new Map();
  function send(g, action) {
    const message = ["logs", g.key, action, g.active, g.ids.join(",")].join(
      "|",
    );
    if (nativeHost) nativeHost.postMessage(message);
    else {
      if (action === "close") g.popup.close();
      else {
        g.popup.postMessage(message, location.origin);
        if (action === "focus") g.popup.focus();
      }
    }
  }
  function prune() {
    if (!nativeHost)
      for (const [key, g] of groups) if (g.popup.closed) groups.delete(key);
  }
  function open(run, detach = false) {
    prune();
    const all = [...groups.values()];
    let g =
      all.find((v) => v.ids.includes(run)) ||
      (!detach && all.find((v) => v.key.startsWith("h")));
    if (!g) {
      const key = (detach ? "d" : "h") + crypto.randomUUID();
      g = { key, ids: [] };
      if (!nativeHost) {
        g.popup = window.open(
          "/#:run:" + run,
          key,
          "popup,width=1100,height=700,resizable=yes",
        );
        if (!g.popup) {
          toast("请允许本机工作台打开弹窗");
          return false;
        }
      }
      groups.set(key, g);
    }
    if (!g.ids.includes(run)) g.ids.push(run);
    g.active = run;
    send(g, "focus");
    return true;
  }
  function receive(e) {
    if (!nativeHost && e.origin !== location.origin) return;
    if (typeof e.data !== "string") return;
    const [type, key, action, run] = e.data.split("|");
    if (nativeHost && type === "closed") return groups.delete(key);
    if (nativeHost && type === "restore") {
      const [, , key, , active, list] = e.data.split("|");
      groups.set(key, { key, active, ids: list.split(",") });
      return;
    }
    prune();
    if (!nativeHost && type === "ready") {
      const g = [...groups.values()].find((v) => v.popup === e.source);
      if (g) send(g, "update");
      return;
    }
    const g = groups.get(key);
    if (
      type !== "logs" ||
      !g ||
      (!nativeHost && g.popup !== e.source) ||
      !g.ids.includes(run)
    )
      return;
    if (action === "select") {
      g.active = run;
      send(g, "update");
      return;
    }
    if (!["detach", "merge", "remove"].includes(action)) return;
    const index = g.ids.indexOf(run);
    g.ids.splice(index, 1);
    if (action !== "remove" && !open(run, action === "detach")) {
      g.ids.splice(index, 0, run);
      return;
    }
    if (!g.ids.length) {
      groups.delete(key);
      send(g, "close");
      return;
    }
    if (g.active === run) g.active = g.ids[Math.min(index, g.ids.length - 1)];
    send(g, "update");
  }
  (nativeHost || window).addEventListener("message", receive);
  return { open };
}

function monitor() {
  document.body.className = "monitor";
  document.body.innerHTML =
    '<header class="top"><img class="brand-icon" alt=""><strong>运行日志</strong><span class="slash">/</span><b id="caption">日志聚合窗</b><span class="push"></span><small id="connection"></small><div id="windowControls"></div></header>' +
    '<div class="log-nav"><div class="log-tabs"></div><button id="compare"></button><button id="moveLog"></button></div><div class="log-grid"></div><div id="toast" hidden></div>';
  setupWindow();
  const grid = $(".log-grid"),
    tabs = $(".log-tabs"),
    compare = $("#compare"),
    move = $("#moveLog");
  const panes = new Map();
  let key = "",
    active = watchId,
    ids = [watchId],
    split = false,
    runs = new Map(),
    lastTabs = "",
    pending = false;
  function command(action, id = active) {
    const message = ["logs", key, action, id].join("|");
    if (nativeHost) nativeHost.postMessage(message);
    else if (window.opener) window.opener.postMessage(message, location.origin);
    else if (action === "remove") window.close();
  }
  function labelsForTabs() {
    const html = ids
      .map((id) => {
        const r = runs.get(id);
        const label = r
          ? r.name +
            " · " +
            (r.instance || "默认实例") +
            (r.port ? " :" + r.port : "")
          : id.slice(0, 8);
        return (
          '<div class="log-tab ' +
          (active === id ? "current" : "") +
          '" data-run="' +
          esc(id) +
          '"><button aria-pressed="' +
          (active === id) +
          '" title="' +
          esc((r?.app || "") + " / " + label + " · PID " + (r?.pid || "—")) +
          '">' +
          dot(r) +
          "<span>" +
          esc(label) +
          '</span></button><button class="close-tab" aria-label="关闭标签" title="关闭标签">' +
          icon("x") +
          "</button></div>"
        );
      })
      .join("");
    if (html !== lastTabs) {
      lastTabs = html;
      tabs.innerHTML = html;
      draw();
      tabs
        .querySelector(".current")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    const r = runs.get(active);
    const title = key.startsWith("d") ? "独立日志" : "日志聚合窗";
    $("#caption").textContent = title + (r ? " · " + r.app : "");
    document.title =
      (r ? r.name + " · " + (r.instance || "默认实例") : title) + " · 日志监控";
  }
  async function tick() {
    if (pending) return;
    pending = true;
    try {
      const state = await api("state");
      runs = new Map(state.runs.map((r) => [r.id, r]));
      labelsForTabs();
      $("#connection").textContent = "";
      for (const [id, p] of panes) p.sync(runs.get(id));
    } catch {
      $("#connection").textContent = "连接中断，正在重试";
    } finally {
      pending = false;
    }
  }
  function layout() {
    if (ids.length < 2) split = false;
    for (const [id, p] of panes)
      if (!ids.includes(id)) {
        p.dispose();
        panes.delete(id);
      }
    grid.classList.toggle("split", split);
    for (const id of ids) {
      if (!panes.has(id)) {
        const root = document.createElement("div");
        root.className = "log-pane";
        grid.append(root);
        root.onpointerdown = () => {
          if (active !== id) command("select", id);
        };
        panes.set(id, { root, ...createLogPane(root, id, tick) });
      }
      const p = panes.get(id);
      p.root.hidden = !split && id !== active;
      p.root.classList.toggle("current", id === active);
      p.fit();
    }
    compare.hidden = ids.length < 2;
    compare.innerHTML =
      icon(split ? "layers" : "layout-dashboard") +
      (split ? "标签视图" : "并排查看");
    move.hidden = !key;
    move.innerHTML = key.startsWith("d")
      ? icon("layers") + "合回聚合窗"
      : icon("external-link") + "拆分窗口";
    labelsForTabs();
    draw();
    tick();
  }
  compare.onclick = () => {
    split = !split;
    layout();
  };
  move.onclick = () => command(key.startsWith("d") ? "merge" : "detach");
  tabs.onclick = (e) => {
    const tab = e.target.closest(".log-tab");
    if (tab)
      command(
        e.target.closest(".close-tab") ? "remove" : "select",
        tab.dataset.run,
      );
  };
  document.addEventListener("keydown", (e) => panes.get(active)?.shortcut(e));
  (nativeHost || window).addEventListener("message", (e) => {
    if (
      !nativeHost &&
      (e.origin !== location.origin || e.source !== window.opener)
    )
      return;
    if (typeof e.data !== "string" || !e.data.startsWith("logs|")) return;
    const [, group, , id, list] = e.data.split("|");
    key = group;
    active = id;
    ids = list.split(",");
    layout();
    if (split) panes.get(active).root.scrollIntoView({ block: "nearest" });
  });
  if (!nativeHost) window.opener?.postMessage("ready", location.origin);
  layout();
  poll = setInterval(tick, 1000);
}
function createLogPane(root, watchId, report) {
  const $ = (q) =>
    root.querySelector(
      q.startsWith("#") ? '[data-field="' + q.slice(1) + '"]' : q,
    );
  const tool = (id, label, glyph, title = label) =>
    '<button type="button" id="' +
    id +
    '" title="' +
    title +
    '" aria-label="' +
    title +
    '">' +
    (glyph ? icon(glyph) : "") +
    label +
    "</button>";
  root.innerHTML =
    '<div class="mon-meta"><span class="pane-title"></span><span id="meta"></span><span class="push"></span><small class="pane-status"></small>' +
    tool("pause", "暂停", "pause") +
    tool("follow", "跟随", "arrow-down-to-line", "跟随最新日志") +
    "</div>" +
    '<div class="mon-tools"><div class="finder">' +
    icon("search") +
    '<input id="find" type="search" autocomplete="off" spellcheck="false" placeholder="查找关键字、类名、Trace ID…  Ctrl+F" aria-label="查找日志">' +
    tool("caseMode", "Aa", "", "区分大小写") +
    tool("whole", "ab", "", "完整单词") +
    '<small id="position"></small>' +
    tool("prev", "", "chevron-up", "上一处 · Shift+Enter") +
    tool("next", "", "chevron-down", "下一处 · Enter") +
    "</div>" +
    levelPicker("level") +
    '<select id="scope" aria-label="显示范围"><option value="all">全部上下文</option><option value="0">仅匹配行</option><option value="3">前后 3 行</option><option value="10">前后 10 行</option></select>' +
    tool("wrap", "", "wrap-text", "自动换行") +
    tool("copyView", "", "copy", "复制当前显示的日志") +
    tool("reset", "", "rotate-ccw", "重置查找和筛选") +
    "</div>" +
    '<div class="terminal" tabindex="0"><div id="log"></div></div>' +
    '<footer><span id="summary"></span><div id="shortcuts"></div><span class="push"></span><span id="stamp"></span></footer>';
  for (const el of root.querySelectorAll("[id]")) {
    el.dataset.field = el.id;
    el.removeAttribute("id");
  }
  const box = $(".terminal"),
    node = $("#log"),
    find = $("#find"),
    level = $("#level"),
    scope = $("#scope");
  let paused = false,
    follow = true,
    exact = false,
    word = false,
    wrap = true,
    raw = null,
    runId,
    lines = [],
    matches = [],
    shown = [],
    currentHit = -1,
    busy = false,
    scheduled;
  const control = (name, enabled) =>
    $("#" + name).setAttribute("aria-pressed", String(enabled));
  function controls() {
    $("#pause").innerHTML = paused
      ? icon("play") + "继续"
      : icon("pause") + "暂停";
    $("#follow").innerHTML =
      icon("arrow-down-to-line") + (follow ? "跟随中" : "跟随");
    control("pause", paused);
    control("follow", follow);
    control("caseMode", exact);
    control("whole", word);
    control("wrap", wrap);
    node.classList.toggle("nowrap", !wrap);
    draw();
  }
  function setFollow(value) {
    if (follow !== value) {
      follow = value;
      controls();
    }
    if (value) box.scrollTop = box.scrollHeight;
  }
  function focusHit(scroll) {
    node.querySelector(".current-hit")?.classList.remove("current-hit");
    const hit = matches[currentHit];
    $("#prev").disabled = $("#next").disabled = !hit;
    $("#position").textContent = hit
      ? currentHit + 1 + " / " + matches.length
      : find.value || level.value
        ? "0 / 0"
        : "";
    if (!hit) return;
    hit.classList.add("current-hit");
    if (scroll) hit.scrollIntoView({ block: "center", inline: "nearest" });
  }
  function step(amount) {
    if (!matches.length) return;
    setFollow(false);
    currentHit = (currentHit + amount + matches.length) % matches.length;
    focusHit(true);
  }
  function processLines(reset = false, dropped = 0) {
    const text = find.value;
    const escaped = text.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
    const boundary = "[\\p{L}\\p{N}_]";
    const re = text
      ? new RegExp(
          word
            ? "(?<!" + boundary + ")" + escaped + "(?!" + boundary + ")"
            : escaped,
          exact ? "gu" : "giu",
        )
      : null;
    const filtering = !!(level.value || text);
    const radius = scope.value === "all" ? Infinity : Number(scope.value);
    const oldTop = box.scrollTop;
    const previous = matches[currentHit];
    const prevLine = String(
      Number(previous?.closest(".log-row")?.dataset.index) - dropped,
    );
    const top = box.getBoundingClientRect().top;
    const anchor =
      dropped &&
      !follow &&
      Array.from(node.querySelectorAll(".log-row")).find(
        (el) => el.getBoundingClientRect().bottom > top,
      );
    const anchorOffset = anchor && anchor.getBoundingClientRect().top;
    const prevOffset = previous?.dataset.offset;
    const rows = lines.map((line, i) => {
      const eligible =
        !level.value || matchingLines([line], "", level.value).length > 0;
      const parts = eligible && re ? Array.from(line.matchAll(re)) : [];
      return { line, i, parts, match: eligible && (!re || parts.length > 0) };
    });
    let through = -1;
    for (const row of rows) {
      if (row.match) through = row.i + radius;
      row.visible = row.i <= through;
    }
    let from = Infinity;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].match) from = i - radius;
      rows[i].visible ||= i >= from;
    }
    const fragment = document.createDocumentFragment();
    matches = [];
    shown = [];
    let last = -1,
      retained = -1;
    for (const { line, i, visible, match, parts } of rows) {
      if (!visible) continue;
      if (last >= 0 && last < i - 1) {
        const gap = document.createElement("div");
        gap.className = "log-gap";
        gap.textContent = "省略 " + (i - last - 1) + " 行";
        fragment.append(gap);
      }
      last = i;
      shown.push(line);
      const row = document.createElement("div");
      row.className =
        "log-row " + lineStyle(line) + (filtering && match ? " hit-row" : "");
      row.dataset.index = i;
      const number = document.createElement("button");
      number.className = "line-num";
      number.textContent = i + 1;
      number.title = "复制第 " + (i + 1) + " 行";
      number.tabIndex = -1;
      const content = document.createElement("span");
      let cursor = 0;
      for (const part of parts) {
        content.append(line.slice(cursor, part.index));
        const mark = document.createElement("mark");
        mark.textContent = part[0];
        mark.dataset.offset = part.index;
        if (prevLine === String(i) && prevOffset === String(part.index))
          retained = matches.length;
        matches.push(mark);
        content.append(mark);
        cursor = part.index + part[0].length;
      }
      content.append(line.slice(cursor));
      if (!text && level.value && match) {
        if (prevLine === String(i)) retained = matches.length;
        matches.push(row);
      }
      row.append(number, content);
      fragment.append(row);
    }
    node.replaceChildren(fragment);
    if (!shown.length)
      node.textContent = lines.length
        ? "没有匹配的日志，试试调整关键字或级别。"
        : "等待日志输出…";
    $("#summary").textContent =
      shown.length +
      " / " +
      lines.length +
      " 行" +
      (raw?.length >= 64000 ? " · 最近 64,000 字符" : "");
    currentHit = !matches.length
      ? -1
      : reset
        ? 0
        : follow
          ? matches.length - 1
          : retained >= 0
            ? retained
            : Math.max(0, Math.min(currentHit, matches.length - 1));
    box.scrollTop = follow ? box.scrollHeight : reset ? 0 : oldTop;
    if (anchor) {
      const replacement = node.querySelector(
        '[data-index="' + (Number(anchor.dataset.index) - dropped) + '"]',
      );
      if (replacement)
        box.scrollTop += replacement.getBoundingClientRect().top - anchorOffset;
    }
    focusHit(reset);
    for (const button of $("#shortcuts").children) {
      button.setAttribute("aria-pressed", String(level.value === button.value));
      button.lastElementChild.textContent = lines.filter(
        (line) => matchingLines([line], "", button.value).length,
      ).length;
    }
  }
  function apply() {
    clearTimeout(scheduled);
    scheduled = null;
    setFollow(!find.value && !level.value);
    processLines(true);
  }
  async function copy(text) {
    if (!text) return toast("当前没有可复制的内容");
    try {
      await navigator.clipboard.writeText(text);
      toast("已复制到剪贴板");
    } catch {
      toast("无法访问剪贴板，请选中文本后按 Ctrl+C");
    }
  }
  $("#shortcuts").innerHTML = ["ERROR", "WARN", "SQL"]
    .map(
      (key) =>
        '<button value="' +
        key +
        '" class="stat-' +
        key +
        '" title="筛选 ' +
        key +
        ' 行">' +
        key +
        " <b>0</b></button>",
    )
    .join("");
  $("#shortcuts").onclick = (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    level.value = level.value === button.value ? "" : button.value;
    if (level.value && scope.value === "all") scope.value = "0";
    apply();
  };
  node.onclick = (e) => {
    if (e.target.matches(".line-num"))
      copy(lines[e.target.parentElement.dataset.index]);
  };
  $("#copyView").onclick = () => copy(shown.join("\n"));
  $("#caseMode").onclick = () => {
    exact = !exact;
    controls();
    apply();
  };
  $("#whole").onclick = () => {
    word = !word;
    controls();
    apply();
  };
  $("#wrap").onclick = () => {
    wrap = !wrap;
    controls();
    if (follow) setFollow(true);
    else focusHit(true);
  };
  $("#prev").onclick = () => step(-1);
  $("#next").onclick = () => step(1);
  $("#reset").onclick = () => {
    find.value = level.value = "";
    scope.value = "all";
    exact = word = false;
    controls();
    apply();
  };
  find.oninput = () => {
    clearTimeout(scheduled);
    scheduled = setTimeout(apply, 110);
  };
  scope.onchange = apply;
  level.onchange = () => {
    if (level.value && scope.value === "all") scope.value = "0";
    apply();
  };
  function shortcut(e) {
    if (e.ctrlKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      find.focus();
      find.select();
    }
    if (
      !e.isComposing &&
      (e.key === "F3" || (e.key === "Enter" && e.target === find))
    ) {
      e.preventDefault();
      if (scheduled) {
        clearTimeout(scheduled);
        scheduled = null;
        apply();
      } else step(e.shiftKey ? -1 : 1);
    }
  }
  box.onscroll = () => {
    if (
      !root.hidden &&
      follow &&
      box.scrollHeight - box.clientHeight - box.scrollTop > 14
    )
      setFollow(false);
  };
  $("#follow").onclick = () => setFollow(!follow);
  $("#pause").onclick = () => {
    paused = !paused;
    controls();
    if (paused) $("#stamp").textContent = "暂停刷新 · 进程继续运行";
    else report();
  };
  async function sync(r) {
    if (busy || paused || root.hidden) return;
    busy = true;
    try {
      const next = r ? await api("log", { id: watchId }) : "";
      if (paused || !root.isConnected) return;
      $(".pane-title").textContent = r
        ? r.name + " · " + (r.instance || "默认实例")
        : "记录不可用";
      $("#meta").textContent = [
        r?.profile,
        r?.port ? "端口 " + r.port : "",
        r?.pid ? "PID " + r.pid : "",
        r ? time(r.time) : "",
        r?.code != null ? "退出码 " + r.code : "",
      ]
        .filter(Boolean)
        .join("   ·   ");
      $(".pane-status").innerHTML = status(r);
      $("#stamp").textContent =
        "同步于 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
      if (next !== raw || r?.id !== runId) {
        // Match the retained suffix when the server rolls its fixed-size log buffer.
        let dropped = 0;
        if (
          raw &&
          runId === r?.id &&
          next.length >= 64000 &&
          !next.startsWith(raw)
        ) {
          const tail = raw.slice(-256);
          const end = next.lastIndexOf(tail);
          const offset = raw.length - tail.length - end;
          if (end >= 0 && offset > 0 && next.startsWith(raw.slice(offset)))
            dropped = cleanLog(raw.slice(0, offset)).split("\n").length - 1;
        }
        raw = next;
        runId = r?.id;
        lines = raw ? cleanLog(raw).replace(/\n$/, "").split("\n") : [];
        processLines(false, dropped);
      }
    } catch {
      $(".pane-status").textContent = "连接中断，正在重试";
    } finally {
      busy = false;
    }
  }
  controls();
  return {
    sync,
    shortcut,
    dispose() {
      clearTimeout(scheduled);
      root.remove();
    },
    fit() {
      if (follow) box.scrollTop = box.scrollHeight;
    },
  };
}
function setupWindow() {
  const control = $("#windowControls");
  const bar = $(".top");
  const send = (action) => nativeHost?.postMessage(action);
  if (!nativeHost) return;
  const button = (cmd, label, glyph) =>
    '<button type="button" data-window="' +
    cmd +
    '" title="' +
    label +
    '" aria-label="' +
    label +
    '">' +
    icon(glyph) +
    "</button>";
  function paint(mode) {
    control.innerHTML =
      button(
        "fullscreen",
        mode === "full" ? "退出全屏" : "全屏",
        mode === "full" ? "minimize" : "maximize",
      ) +
      button("min", "最小化", "minus") +
      button(
        "max",
        mode === "normal" ? "最大化" : "还原",
        mode === "normal" ? "square" : "copy",
      ) +
      button("close", "关闭窗口，后台继续运行", "x");
    draw();
  }
  paint("normal");
  nativeHost.addEventListener("message", (e) => {
    if (["normal", "max", "full"].includes(e.data)) paint(e.data);
  });
  control.onclick = (e) => {
    const b = e.target.closest("button");
    if (b) send(b.dataset.window);
  };
  bar.ondblclick = (e) => {
    if (!e.target.closest("button")) send("max");
  };
  bar.onmousedown = (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const x = e.clientX,
      y = e.clientY;
    function move(ev) {
      if (Math.abs(ev.clientX - x) + Math.abs(ev.clientY - y) < 4) return;
      done();
      if (ev.buttons === 1) send("drag");
    }
    function done() {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", done);
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", done);
  };
  window.addEventListener("keydown", (e) => {
    if (
      e.key === "F11" ||
      (e.key === "Escape" &&
        control.querySelector('[title="退出全屏"]') &&
        !modal.open)
    ) {
      e.preventDefault();
      send("fullscreen");
    }
  });
}
function contextualActions(x) {
  const r = page === 2 ? x : x && latest(x);
  const stop = btn("stop", "停止", "square", "danger");
  const editBtn = btn("edit", x?.draft ? "审核" : "编辑", "pencil");
  const logs = btn("watch", "查看日志", "external-link");
  let actions;
  if (page === 1)
    actions = (x ? editBtn : "") + btn("add", "添加工具", "plus", "primary");
  else if (page === 2) actions = x ? logs + (live(r) ? stop : "") : "";
  else if (overview || !x) {
    actions =
      (members().some((c) => c.kind === "启动" && !c.draft && !live(latest(c)))
        ? btn("batch", "批量启动", "list-start")
        : "") + btn("add", "新建配置", "plus", "primary");
  } else {
    const start = btn(
      "start",
      x.kind === "脚本" ? "执行" : x.kind,
      "play",
      "primary",
    );
    actions =
      editBtn +
      logs +
      (live(r) ? stop : x.draft ? "" : start) +
      (live(r) && !activeRuns(x).some((v) => !v.extra)
        ? btn("start", "启动默认实例", "play")
        : "") +
      extraButton(x);
  }
  $("#context").innerHTML = actions;
}
function batchDialog() {
  const options = members().filter(
    (c) => c.kind === "启动" && !c.draft && !live(latest(c)),
  );
  const body = options
    .map(
      (c) =>
        '<label class="batch-row"><input type="checkbox" name="' +
        c.id +
        '">' +
        esc(c.name) +
        "<small>" +
        esc(c.profile) +
        "</small></label>",
    )
    .join("");
  show(
    "批量启动 · " + esc(project),
    "<p>选择要启动的服务。已运行的服务、草稿、构建和脚本已排除。</p>" + body,
    "启动所选",
    async (data) => {
      const checked = options.filter((c) => data[c.id]);
      if (!checked.length) throw Error("请至少选择一项服务");
      const errors = [];
      const submit = form.querySelector(".primary");
      submit.disabled = true;
      try {
        for (const c of checked) {
          try {
            await api("start", { id: c.id });
            id = c.id;
            const input = form.elements.namedItem(c.id);
            input.checked = false;
            input.disabled = true;
          } catch (e) {
            errors.push(c.name + " · " + e.message);
          }
        }
        if (errors.length) {
          await refresh();
          throw Error(errors.join("；"));
        }
        toast("已提交 " + checked.length + " 个启动请求");
      } finally {
        submit.disabled = false;
      }
    },
  );
}
function matchingLines(lines, text, key) {
  const types = {
    ERROR: /\b(ERROR|FATAL)\b|Exception|Traceback/,
    WARN: /\bWARN(ING)?\b/,
    SQL: /Preparing|Parameters|Total|DELETE FROM|INSERT INTO|UPDATE.*SET|SELECT.*FROM/i,
  };
  const re = key && (types[key] || new RegExp("\\b" + key + "\\b"));
  const q = text.toLowerCase();
  return lines.filter(
    (line) =>
      (!q || line.toLowerCase().includes(q)) &&
      (!re || re.test(line.slice(0, 8192))),
  );
}
let mainLog = {};
function logTools() {
  const logKey = latest(current())?.id || id;
  if (mainLog.id !== logKey) {
    const same = mainLog.config === id;
    mainLog = {
      id: logKey,
      config: id,
      follow: true,
      paused: false,
      query: same ? mainLog.query : "",
      type: same ? mainLog.type : "",
    };
  }
  return (
    '<div class="logTools"><label class="search">' +
    icon("search") +
    '<input type="search" placeholder="搜索日志" aria-label="搜索日志" id="mainFind" value="' +
    esc(mainLog.query) +
    '"></label>' +
    levelPicker("mainLevel", mainLog.type) +
    '<button id="mainPause"></button><button id="mainFollow"></button></div>'
  );
}
function paintMain(node, msg) {
  const state = mainLog,
    box = node.parentNode;
  function controls() {
    $("#mainPause").innerHTML = state.paused
      ? icon("play") + "继续"
      : icon("pause") + "暂停";
    $("#mainFollow").innerHTML =
      icon("arrow-down-to-line") + (state.follow ? "跟随" : "到底部");
    $("#mainFollow").classList.toggle("selected", state.follow);
    draw();
  }
  function paint() {
    const lines = matchingLines(
      cleanLog(state.msg || "").split("\n"),
      state.query,
      state.type,
    );
    paintLines(node, lines.length ? lines : ["无匹配日志"]);
    box.scrollTop = state.follow ? box.scrollHeight : state.offset || 0;
  }
  const first = !node.bound;
  if (first) {
    node.bound = true;
    controls();
    $("#mainFind").oninput = (e) => {
      state.query = e.target.value;
      paint();
    };
    $("#mainLevel").onchange = (e) => {
      state.type = e.target.value;
      paint();
    };
    $("#mainPause").onclick = () => {
      state.paused = !state.paused;
      controls();
      if (!state.paused) {
        state.msg = state.latest;
        paint();
      }
    };
    $("#mainFollow").onclick = () => {
      state.follow = true;
      box.scrollTop = box.scrollHeight;
      controls();
    };
    box.onscroll = () => {
      if (!node.isConnected) return;
      state.offset = box.scrollTop;
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 12;
      if (atEnd !== state.follow) {
        state.follow = atEnd;
        controls();
      }
    };
  }
  state.latest = msg;
  if (!state.paused && state.msg !== msg) {
    state.msg = msg;
    paint();
  } else if (first) paint();
}
const nativeHost = window.chrome?.webview;
let logHub;
if (watching) monitor();
else {
  logHub = createLogHub();
  setupWindow();
  refresh().catch((e) => toast(e.message));
  poll = setInterval(() => {
    if (!loading && !modal.open)
      refresh(false).catch(() => toast("本地服务未连接，请重新启动工作台"));
  }, 1200);
}

$(".brand-icon").src = document.querySelector('link[rel="icon"]').href;
