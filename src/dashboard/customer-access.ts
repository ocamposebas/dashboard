import "./customer-access.css";

interface AccessBlock {
  id: string;
  kind: "account" | "ip";
  target: string;
  reason: string;
  createdAt: string;
  createdBy: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

const dialog = document.querySelector<HTMLDialogElement>("#customer-access-dialog")!;
const form = document.querySelector<HTMLFormElement>("#customer-access-form")!;
const kind = form.elements.namedItem("kind") as HTMLSelectElement;
const target = form.elements.namedItem("target") as HTMLInputElement;
const reason = form.elements.namedItem("reason") as HTMLTextAreaElement;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const status = document.querySelector<HTMLElement>("#customer-access-status")!;
const list = document.querySelector<HTMLElement>("#customer-access-list")!;
let customer: { email: string; id: number } | null = null;
let pending = false;

function updateTarget() {
  const account = kind.value === "account";
  target.type = account ? "email" : "text";
  dialog.querySelector("#customer-access-target-label")!.textContent = account ? "Customer email" : "IPv4 or IPv6 address";
}

function row(block: AccessBlock): HTMLElement {
  const element = document.createElement("article");
  const title = document.createElement("strong");
  title.textContent = `${block.kind === "ip" ? "IP" : "Account"} · ${block.target}`;
  const message = document.createElement("p");
  message.textContent = block.reason;
  const audit = document.createElement("small");
  audit.textContent = block.revokedAt
    ? `Unblocked by ${block.revokedBy} · ${new Date(block.revokedAt).toLocaleString()}`
    : `Blocked by ${block.createdBy} · ${new Date(block.createdAt).toLocaleString()}`;
  element.append(title, message, audit);
  if (!block.revokedAt) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button--secondary";
    button.textContent = "Unblock";
    button.addEventListener("click", () => void request("PATCH", { id: block.id }));
    element.append(button);
  }
  return element;
}

function render(blocks: AccessBlock[]) {
  list.replaceChildren();
  const active = blocks.filter((block) => !block.revokedAt);
  const heading = document.createElement("h3");
  heading.textContent = active.length ? `Active blocks (${active.length})` : "No active blocks";
  list.append(heading, ...active.map(row));
  const revoked = blocks.filter((block) => block.revokedAt);
  if (revoked.length) {
    const history = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Recent unblock history";
    history.append(summary, ...revoked.map(row));
    list.append(history);
  }
}

async function request(method: "GET" | "POST" | "PATCH", data?: object) {
  if (pending) return;
  pending = true;
  submit.disabled = true;
  status.textContent = method === "GET" ? "Loading access blocks…" : "Saving…";
  try {
    const response = await fetch("/api/customers/access-blocks", {
      method, cache: "no-store", credentials: "same-origin",
      ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Access blocks are temporarily unavailable.");
    render(body.blocks);
    if (method === "POST") reason.value = "";
    status.textContent = method === "POST" ? "Block saved." : method === "PATCH" ? "Access restored." : "";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not save access changes.";
  } finally {
    pending = false;
    submit.disabled = false;
  }
}

export function openCustomerAccess(email = "", customerId: number | null = null) {
  form.reset();
  kind.value = "account";
  updateTarget();
  target.value = email;
  customer = email && customerId ? { email: email.toLowerCase(), id: customerId } : null;
  dialog.showModal();
  void request("GET");
}

export function initCustomerAccess() {
  document.querySelector("#open-customer-access")!.addEventListener("click", () => openCustomerAccess());
  kind.addEventListener("change", () => { target.value = ""; updateTarget(); });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = target.value.trim();
    const customerId = kind.value === "account" && value.toLowerCase() === customer?.email ? customer.id : null;
    void request("POST", { kind: kind.value, target: value, customerId, reason: reason.value });
  });
}
