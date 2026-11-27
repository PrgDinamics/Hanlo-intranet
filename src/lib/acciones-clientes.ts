"use server";

import { revalidatePath } from "next/cache";
import { getSesion, puede } from "@/lib/sesion";

/** Cambiar el vendedor de un cliente (quien ve todos los clientes). Vacío = sin vendedor */
export async function asignarVendedor(clienteId: string, perfilId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { supabase, permisos } = await getSesion();
  if (!permisos.clientes_todos) return { ok: false, error: "No tienes permiso para asignar clientes" };
  const { error } = await supabase.rpc("asignar_vendedor_cliente", { p_id: clienteId, p_perfil: perfilId || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/clientes", "layout");
  return { ok: true };
}

/** ¿Las cotizaciones a este cliente necesitan autorización? (empresa ya registrada con el mismo contacto) */
export async function clienteBloqueado(clienteId: string): Promise<boolean> {
  const { supabase, permisos } = await getSesion();
  // Quien aprueba no queda bloqueado
  if (!clienteId || puede(permisos, "aprobar")) return false;
  const { data } = await supabase.rpc("cliente_bloqueado", { p_id: clienteId });
  return data === true;
}
