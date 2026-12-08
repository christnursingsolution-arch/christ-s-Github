import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export type InvCategory = "learning_material" | "equipment" | "consumable" | "uniform";

export const INV_CATEGORY_LABELS: Record<InvCategory, string> = {
  learning_material: "Learning materials",
  equipment: "Equipment",
  consumable: "Consumables",
  uniform: "Uniform stock",
};

export interface InvStore { id: string; name: string; address: string | null; is_open: boolean; sort_order: number }
export interface InvItem {
  id: string; name: string; category: InvCategory; unit: string; track_each: boolean; returnable: boolean;
  replacement_price: number; reorder_level: number; qualification_id: string | null;
  uniform_item_id: string | null; uniform_size: string | null; notes: string | null; active: boolean;
}
export interface InvStock { item_id: string; store_id: string; quantity: number }
export interface InvAsset { id: string; item_id: string; asset_number: string; serial_number: string | null; store_id: string | null; status: "in_store" | "out" | "repair" | "lost" | "written_off"; notes: string | null }
export interface InvLoan {
  id: string; item_id: string; asset_id: string | null; store_id: string | null; student_id: string | null; staff_id: string | null;
  quantity: number; status: "out" | "kept" | "returned" | "lost" | "damaged"; due_back: string | null; note: string | null;
  issued_by: string | null; issued_at: string; closed_by: string | null; closed_at: string | null; close_note: string | null;
  students?: { id: string; first_names: string; surname: string; student_number: string } | null;
}
export interface InvCharge {
  id: string; student_id: string; loan_id: string | null; item_id: string | null; description: string; amount: number;
  status: "pending" | "approved" | "rejected" | "cancelled"; requested_by: string | null; requested_at: string;
  decided_by: string | null; decided_at: string | null; decision_note: string | null;
  students?: { id: string; first_names: string; surname: string; student_number: string } | null;
}
export interface InvMovement {
  id: string; item_id: string; asset_id: string | null; store_id: string | null; kind: string; change: number; unit_cost: number | null;
  loan_id: string | null; student_id: string | null; staff_id: string | null; note: string | null; done_by: string | null; done_at: string;
}

export const ASSET_STATUS: Record<InvAsset["status"], { label: string; tone: "green" | "gold" | "red" | "slate" }> = {
  in_store: { label: "In the store", tone: "green" },
  out: { label: "Handed out", tone: "gold" },
  repair: { label: "Being repaired", tone: "slate" },
  lost: { label: "Lost", tone: "red" },
  written_off: { label: "Written off", tone: "slate" },
};

export const LOAN_STATUS: Record<InvLoan["status"], { label: string; tone: "green" | "gold" | "red" | "slate" }> = {
  out: { label: "Must be returned", tone: "gold" },
  kept: { label: "Given to keep", tone: "green" },
  returned: { label: "Returned", tone: "slate" },
  lost: { label: "Lost", tone: "red" },
  damaged: { label: "Damaged", tone: "red" },
};

export const MOVE_LABELS: Record<string, string> = {
  receive: "Stock in", issue: "Handed out", return: "Returned", use: "Used", transfer_out: "Moved out",
  transfer_in: "Moved in", count: "Stock-take", write_off: "Written off", lost: "Lost", damaged: "Damaged",
};

/** Stores, items, stock levels and assets – everything the stock screens need. */
export function useInventory() {
  return useQuery({
    queryKey: ["inventory", "base"],
    refetchInterval: 30_000,
    queryFn: async () => {
      const [stores, items, stock, assets] = await Promise.all([
        supabase.from("inventory_stores").select("*").order("sort_order").order("name"),
        supabase.from("inventory_items").select("*").order("name"),
        supabase.from("inventory_stock").select("*"),
        supabase.from("inventory_assets").select("*").order("asset_number"),
      ]);
      const err = stores.error || items.error || stock.error || assets.error;
      if (err) {
        if (/inventory_/.test(err.message)) return null; // database update 052 not run yet
        throw err;
      }
      return {
        stores: stores.data as InvStore[],
        items: items.data as InvItem[],
        stock: stock.data as InvStock[],
        assets: assets.data as InvAsset[],
      };
    },
  });
}

export type InventoryData = NonNullable<ReturnType<typeof useInventory>["data"]>;

export const onHand = (d: InventoryData, itemId: string, storeId?: string) =>
  d.stock.filter((s) => s.item_id === itemId && (!storeId || s.store_id === storeId)).reduce((t, s) => t + s.quantity, 0);

export function useLoans(opts: { studentId?: string; open?: boolean } = {}) {
  return useQuery({
    queryKey: ["inventory", "loans", opts.studentId ?? null, opts.open ?? null],
    refetchInterval: 30_000,
    queryFn: async () => {
      let q = supabase.from("inventory_loans").select("*, students(id, first_names, surname, student_number)").order("issued_at", { ascending: false }).limit(500);
      if (opts.studentId) q = q.eq("student_id", opts.studentId);
      if (opts.open) q = q.eq("status", "out");
      const { data, error } = await q;
      if (error) {
        if (/inventory_/.test(error.message)) return null;
        throw error;
      }
      return data as InvLoan[];
    },
  });
}

export function useCharges(opts: { studentId?: string } = {}) {
  return useQuery({
    queryKey: ["inventory", "charges", opts.studentId ?? null],
    refetchInterval: 30_000,
    queryFn: async () => {
      let q = supabase.from("inventory_charges").select("*, students(id, first_names, surname, student_number)").order("requested_at", { ascending: false }).limit(300);
      if (opts.studentId) q = q.eq("student_id", opts.studentId);
      const { data, error } = await q;
      if (error) {
        if (/inventory_/.test(error.message)) return null;
        throw error;
      }
      return data as InvCharge[];
    },
  });
}

/** Calls an inventory function in the database; returns the status ("done", "wrong_key", …). */
export async function invCall(fn: string, args: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return (data as { status?: string } | null)?.status ?? "done";
}
