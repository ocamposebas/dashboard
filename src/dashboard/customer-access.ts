import "./customer-access.css";

type Customer = { email: string; displayName: string };
type Preview = { email: string; customerId: number | null; customerName: string | null; verifiedIp: { ip: string; lastSeenAt: string } | null };
type BlockKind = "account" | "ip";
type Block = {
  id: string; kind: BlockKind; target: string; reason: string;
  customerId: number | null; customerName: string | null; linkedIp: string | null;
  createdAt: string; createdBy: string; revokedAt: string | null; revokedBy: string | null;
};

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = get<HTMLFormElement>("customer-access-form");
const target = form.elements.namedItem("target") as HTMLInputElement;
const reason = form.elements.namedItem("reason") as HTMLTextAreaElement;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const editor = get("customer-access-editor");
const newBlock = get("customer-access-new");
const accountMode = get("customer-access-mode-account");
const ipMode = get("customer-access-mode-ip");
const status = get("customer-access-status");
const formStatus = get("customer-access-form-status");
const suggestions = get("customer-access-suggestions");
const previewPanel = get("customer-access-preview");
const search = get<HTMLInputElement>("customer-access-search");
const list = get("customer-access-list");
const accessTab = get("open-customer-access");
const directoryTab = get("open-customer-directory");
const activeTab = get("customer-access-active");
const historyTab = get("customer-access-history");
let entries: Block[] = [];
let loaded = false;
let kind: BlockKind = "account";
let active = true;
let pending = false;
let previewRequest = 0;

function text(tag: string, value: string, className?: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function view(access: boolean) {
  get("customers-title").textContent = access ? "Storefront access" : "Customer directory";
  get("customers-description").hidden = access;
  get("customer-access-description").hidden = !access;
  get("customer-directory-actions").hidden = access;
  get("customer-directory-view").hidden = access;
  get("customer-access-workspace").hidden = !access;
  directoryTab.setAttribute("aria-pressed", String(!access));
  accessTab.setAttribute("aria-pressed", String(access));
}

function updateMode() {
  const account = kind === "account";
  accountMode.setAttribute("aria-pressed", String(account));
  ipMode.setAttribute("aria-pressed", String(!account));
  target.placeholder = account ? "Search by name or email" : "IPv4 or IPv6";
  get("customer-access-target-label").textContent = account ? "Customer name or email" : "IP address";
  submit.textContent = account ? "Block customer" : "Block IP";
  previewRequest += 1;
  previewPanel.hidden = true;
  suggestions.hidden = true;
  formStatus.textContent = "";
}

function showEditor(open: boolean, email = "") {
  editor.hidden = !open;
  newBlock.setAttribute("aria-expanded", String(open));
  kind = "account";
  target.value = email;
  reason.value = "";
  updateMode();
  if (open && email) {
    void preview(email);
    reason.focus();
  } else if (open) target.focus();
  else newBlock.focus();
}

function setActive(value: boolean) {
  active = value;
  activeTab.setAttribute("aria-pressed", String(active));
  historyTab.setAttribute("aria-pressed", String(!active));
  render();
}

async function send(path: string, method = "GET", data?: object) {
  const response = await fetch(`/api/customers/access-blocks${path}`, {
    method, cache: "no-store", credentials: "same-origin",
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error || "Access blocks are temporarily unavailable.");
  return payload;
}

async function preview(email: string) {
  const revision = ++previewRequest;
  suggestions.hidden = true;
  previewPanel.hidden = false;
  previewPanel.textContent = "Checking linked account and IP…";
  try {
    const data: Preview = await send("/preview", "POST", { target: email });
    if (revision !== previewRequest) return;
    const account = data.customerId ? `${data.customerName || "Customer"} · #${data.customerId}` : "Email only";
    const ip = data.verifiedIp ? `Verified IP ${data.verifiedIp.ip} · ${new Date(data.verifiedIp.lastSeenAt).toLocaleDateString()}` : "No recent verified IP";
    previewPanel.replaceChildren(text("strong", account), text("span", ip));
  } catch (error) {
    if (revision === previewRequest) previewPanel.textContent = (error as Error).message;
  }
}

function row(block: Block): HTMLElement {
  const element = document.createElement("article");
  element.className = "customer-access-row";
  const title = block.customerName || block.target;
  const identity = document.createElement("div");
  identity.className = "customer-access-identity";
  const initials = block.customerName?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const mark = text("span", block.kind === "ip" ? "IP" : initials || "@", "customer-access-mark");
  mark.setAttribute("aria-hidden", "true");
  const name = document.createElement("div");
  name.append(text("strong", title));
  if (block.customerName) name.append(text("span", block.target));
  identity.append(mark, name);

  const coverage = document.createElement("div");
  coverage.className = "customer-access-coverage";
  if (block.kind === "account") {
    coverage.append(text("span", "Email"));
    if (block.customerId) coverage.append(text("span", `Account #${block.customerId}`));
    if (block.linkedIp) coverage.append(text("span", `IP ${block.linkedIp}`));
  } else coverage.append(text("span", "IP only"));

  const audit = document.createElement("div");
  audit.className = "customer-access-audit";
  const actor = (block.revokedAt ? block.revokedBy : block.createdBy) || "Workspace";
  const action = text("span", `${block.revokedAt ? "Lifted" : "Blocked"} by ${actor.replace(/\s+\([^()]+\)$/, "")}`);
  action.title = actor;
  const timestamp = block.revokedAt || block.createdAt;
  const time = document.createElement("time");
  time.dateTime = timestamp;
  time.textContent = new Date(timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  audit.append(action, time);

  const actions = document.createElement("div");
  actions.className = "customer-access-row-actions";
  if (!block.revokedAt) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button--secondary";
    button.textContent = "Unblock";
    button.setAttribute("aria-label", `Unblock ${title}`);
    button.addEventListener("click", () => void request("PATCH", { id: block.id }));
    actions.append(button);
  }
  element.append(identity, coverage, text("p", block.reason, "customer-access-reason"), audit, actions);
  return element;
}

function render() {
  if (!loaded) return;
  const term = search.value.trim().toLowerCase();
  const count = entries.filter((block) => !block.revokedAt).length;
  const countLabel = get("customer-access-count");
  countLabel.textContent = String(count);
  countLabel.hidden = false;
  const visible = entries.filter((block) => active === !block.revokedAt &&
    (!term || [block.target, block.customerName, block.linkedIp, block.reason, block.customerId].some((value) => String(value ?? "").toLowerCase().includes(term))));
  get("customer-access-columns").hidden = visible.length === 0;
  list.replaceChildren(...(visible.length ? visible.map(row) : [text("p", term ? "No matching blocks." : active ? "No active blocks." : "No blocks have been lifted.", "customer-access-empty")]));
}

async function request(method: "GET" | "POST" | "PATCH", data?: object) {
  if (pending) return;
  pending = true;
  submit.disabled = true;
  const feedback = method === "POST" ? formStatus : status;
  feedback.removeAttribute("data-error");
  feedback.textContent = method === "GET" ? (loaded ? "Refreshing…" : "Loading access blocks…") : "Saving…";
  list.setAttribute("aria-busy", "true");
  try {
    const payload = await send("", method, data);
    entries = payload.blocks;
    loaded = true;
    if (method === "POST") {
      search.value = "";
      setActive(true);
      showEditor(false);
    } else render();
    status.textContent = method === "POST" ? "Block saved." : method === "PATCH" ? "Block lifted." : "";
  } catch (error) {
    feedback.dataset.error = "true";
    feedback.textContent = (error as Error).message;
  } finally {
    pending = false;
    submit.disabled = false;
    list.setAttribute("aria-busy", "false");
  }
}

export function openCustomerAccess(email = "") {
  view(true);
  if (email) showEditor(true, email);
  void request("GET");
}

export function initCustomerAccess(customers: () => Customer[]) {
  accessTab.addEventListener("click", () => openCustomerAccess());
  directoryTab.addEventListener("click", () => view(false));
  newBlock.addEventListener("click", () => showEditor(editor.hidden));
  get("customer-access-cancel").addEventListener("click", () => showEditor(false));
  get("customer-access-refresh").addEventListener("click", () => void request("GET"));
  search.addEventListener("input", render);
  activeTab.addEventListener("click", () => setActive(true));
  historyTab.addEventListener("click", () => setActive(false));
  for (const [button, mode] of [[accountMode, "account"], [ipMode, "ip"]] as const) {
    button.addEventListener("click", () => {
      if (kind === mode) return;
      kind = mode;
      target.value = "";
      updateMode();
      target.focus();
    });
  }
  target.addEventListener("input", () => {
    updateMode();
    const term = target.value.trim().toLowerCase();
    if (kind !== "account" || term.length < 2) return;
    const matches = customers().filter(({ email, displayName }) => email &&
      (email.toLowerCase().includes(term) || displayName.toLowerCase().includes(term))).slice(0, 6);
    suggestions.replaceChildren(...matches.map((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.append(text("strong", item.displayName), text("span", item.email));
      button.addEventListener("click", () => { target.value = item.email; void preview(item.email); reason.focus(); });
      return button;
    }));
    suggestions.hidden = matches.length === 0;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term)) {
      const revision = previewRequest;
      window.setTimeout(() => { if (revision === previewRequest) void preview(term); }, 300);
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = target.value.trim();
    if (kind === "account" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      formStatus.dataset.error = "true";
      formStatus.textContent = "Select a customer or enter a valid email.";
      target.focus();
      return;
    }
    suggestions.hidden = true;
    void request("POST", { kind, target: value, reason: reason.value });
  });
  updateMode();
}
