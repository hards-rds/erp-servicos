"use client";

import { CircleCheck, Mail, RefreshCw, Send } from "lucide-react";
import { useFormStatus } from "react-dom";

export function DriverActionButton({ action, label, secondary = false }: { action: "send" | "consult" | "retry" | "email" | "issue" | "close"; label: string; secondary?: boolean }) {
  const { pending } = useFormStatus();
  const Icon = action === "email" ? Mail : action === "close" ? CircleCheck : action === "consult" || action === "retry" ? RefreshCw : Send;
  return <button className={secondary ? "ghost-button" : "primary-button"} type="submit" name="action" value={action} disabled={pending}><Icon size={18} /> {pending ? "Aguarde..." : label}</button>;
}
