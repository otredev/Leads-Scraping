"use client";

import { MessageCircle } from "lucide-react";
import type { Client } from "@/core/clients";
import { clientAsLead, renderTemplate, whatsappLink } from "@/core/templates";
import { useData } from "../data/DataProvider";
import { Popover } from "../leads/Popover";

/** Escribir a un cliente por WhatsApp, con o sin plantilla (los leads no tienen este botón). */
export function WhatsAppButton({ client }: { client: Client }) {
  const { settings } = useData();
  const plain = whatsappLink(client);
  if (!plain) return null;
  const templates = (settings?.templates ?? []).filter((t) => t.channel === "whatsapp");
  const icon = <MessageCircle className="size-4" aria-hidden />;
  if (!templates.length)
    return (
      <a className="btn" href={plain} target="_blank" rel="noreferrer">
        {icon} WhatsApp
      </a>
    );
  const item = "flex w-full flex-col rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2";
  return (
    <Popover
      buttonClassName="btn"
      width="w-72"
      label={
        <>
          {icon} WhatsApp
        </>
      }
    >
      {(close) => (
        <>
          <a className={item} href={plain} target="_blank" rel="noreferrer" onClick={close}>
            Abrir chat sin plantilla
          </a>
          {templates.map((t) => (
            <a key={t.id} className={item} href={whatsappLink(client, t, settings)} target="_blank" rel="noreferrer" onClick={close}>
              {t.name}
              <span className="line-clamp-2 text-xs text-muted">{renderTemplate(t.body, clientAsLead(client), settings)}</span>
            </a>
          ))}
        </>
      )}
    </Popover>
  );
}
