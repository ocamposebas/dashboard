import "./customer-access.css";

type Customer = { email: string; displayName: string };
type Preview = { email: string; customerId: number | null; customerName: string | null; verifiedIp: { ip: string; lastSeenAt: string } | null };
type Block = {
  id: string; kind: "account" | "ip"; target: string; reason: string;
  customerId: number | null; customerName: string | null; linkedIp: string | null;
  createdAt: string; createdBy: string; revokedAt: string | null; revokedBy: string | null;
};

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = get<HTMLFormElement>("customer-access-form");
const kind = form.elements.namedItem("kind") as HTMLSelectElement;
const target = form.elements.namedItem("target") as HTMLInputElement;
const reason = form.elements.namedItem("reason") as HTMLTextAreaElement;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const status = get("customer-access-status");
const suggestions = get("customer-access-suggestions");
const previewPanel = get("customer-access-preview");
const search = get<HTMLInputElement>("customer-access-search");
const list = get("customer-access-list");
const accessTab = get("open-customer-access");
const directoryTab = get("open-customer-directory");
const activeTab = get("customer-access-active");
const historyTab = get("customer-access-history");
let entries: Block[] = [];
let active = true;
let pending = false;
let previewRequest = 0;

function text(tag: string, value: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = value;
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
  const account = kind.value === "account";
  target.placeholder = account ? "Search by name or email" : "IPv4 or IPv6";
  get("customer-access-target-label").textContent = account ? "Customer name or email" : "IP address";
  submit.textContent = account ? "Block customer" : "Block IP";
  previewRequest += 1;
  previewPanel.hidden = true;
  suggestions.hidden = true;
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
    const ip = data.verifiedIp ? `${data.verifiedIp.ip} · ${new Date(data.verifiedIp.lastSeenAt).toLocaleDateString()}` : "No recent verified IP";
    previewPanel.replaceChildren(text("strong", account), text("span", `Latest verified IP: ${ip}`));
  } catch (error) {
    if (revision === previewRequest) previewPanel.textContent = (error as Error).message;
  }
}

function row(block: Block): HTMLElement {
  const element = document.createElement("article");
  const heading = document.createElement("header");
  const identity = document.createElement("div");
  identity.append(text("strong", block.customerName || block.target));
  if (block.customerName) identity.append(text("span", block.target));
  heading.append(identity);
  if (!block.revokedAt) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button--secondary";
    button.textContent = "Unblock";
    button.addEventListener("click", () => void request("PATCH", { id: block.id }));
    heading.append(button);
  }
  const coverage = document.createElement("div");
  coverage.className = "customer-access-coverage";
  if (block.kind === "account") {
    coverage.append(text("span", "Email"));
    if (block.customerId) coverage.append(text("span", `Account #${block.customerId}`));
    if (block.linkedIp) coverage.append(text("span", `IP ${block.linkedIp}`));
  } else coverage.append(text("span", "IP only"));
  const audit = block.revokedAt
    ? `Unblocked by ${block.revokedBy} · ${new Date(block.revokedAt).toLocaleString()}`
    : `Blocked by ${block.createdBy} · ${new Date(block.createdAt).toLocaleString()}`;
  element.append(heading, coverage, text("p", block.reason), text("small", audit));
  return element;
}

function render() {
  const term = search.value.trim().toLowerCase();
  const count = entries.filter((block) => !block.revokedAt).length;
  get("customer-access-count").textContent = `${count} active ${count === 1 ? "block" : "blocks"}`;
  const visible = entries.filter((block) => active === !block.revokedAt &&
    (!term || [block.target, block.customerName, block.linkedIp, block.reason, block.customerId].some((value) => String(value ?? "").toLowerCase().includes(term))));
  list.replaceChildren(...(visible.length ? visible.map(row) : [text("p", term ? "No matching blocks." : active ? "No active blocks." : "No blocks have been lifted.")]));
}

async function request(method: "GET" | "POST" | "PATCH", data?: object) {
  if (pending) return;
  pending = true;
  submit.disabled = true;
  status.textContent = method === "GET" ? "Loading access blocks…" : "Saving…";
  try {
    const payload = await send("", method, data);
    entries = payload.blocks;
    if (method === "POST") reason.value = "";
    render();
    status.textContent = method === "POST" ? "Block saved." : method === "PATCH" ? "Block lifted." : "";
  } catch (error) {
    status.textContent = (error as Error).message;
  } finally {
    pending = false;
    submit.disabled = false;
  }
}

export function openCustomerAccess(email = "") {
  view(true);
  if (email) {
    kind.value = "account";
    target.value = email;
    reason.value = "";
    updateMode();
    void preview(email);
    reason.focus();
  }
  void request("GET");
}

export function initCustomerAccess(customers: () => Customer[]) {
  accessTab.addEventListener("click", () => openCustomerAccess());
  directoryTab.addEventListener("click", () => view(false));
  get("customer-access-refresh").addEventListener("click", () => void request("GET"));
  search.addEventListener("input", render);
  for (const [tab, value] of [[activeTab, true], [historyTab, false]] as const) {
    tab.addEventListener("click", () => {
      active = value;
      activeTab.setAttribute("aria-pressed", String(active));
      historyTab.setAttribute("aria-pressed", String(!active));
      render();
    });
  }
  kind.addEventListener("change", () => { target.value = ""; updateMode(); });
  target.addEventListener("input", () => {
    updateMode();
    const term = target.value.trim().toLowerCase();
    if (kind.value !== "account" || term.length < 2) return;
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
    if (kind.value === "account" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      status.textContent = "Select a customer or enter a valid email.";
      target.focus();
      return;
    }
    suggestions.hidden = true;
    void request("POST", { kind: kind.value, target: value, reason: reason.value });
  });
  updateMode();
}
