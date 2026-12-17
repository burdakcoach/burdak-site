"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { kyivToday } from "@/lib/weekdays";

const MEASUREMENT_NUMBER_FIELDS = [
  "weight",
  "neck",
  "chest",
  "waist",
  "hips",
  "thigh",
  "calf",
  "biceps",
] as const;

export async function addMeasurement(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: client } = await supabase
    .from("clients")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (!client) {
    return;
  }

  const today = kyivToday();
  const requestedDate = formData.get("date");
  const date =
    typeof requestedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : today;

  if (date > today) {
    return;
  }

  const payload: Record<string, string | number | null> = {
    client_id: client.id,
    date,
  };

  for (const key of MEASUREMENT_NUMBER_FIELDS) {
    const raw = formData.get(key);
    payload[key] = raw != null && String(raw).trim() !== "" ? Number(raw) : null;
  }

  const wellbeing = formData.get("wellbeing");
  payload.wellbeing = wellbeing != null && String(wellbeing).trim() !== "" ? String(wellbeing).trim() : null;

  const comment = formData.get("comment");
  payload.comment = comment != null && String(comment).trim() !== "" ? String(comment).trim() : null;

  await supabase.from("measurements").upsert(payload, { onConflict: "client_id,date" });

  revalidatePath("/dashboard/progress");
}

export async function uploadPhoto(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: client } = await supabase
    .from("clients")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (!client) {
    return;
  }

  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) {
    return;
  }

  const angle = String(formData.get("angle") || "") || null;
  const note = String(formData.get("note") || "") || null;

  const ext = (file.name.split(".").pop() || "jpg").replace(/[^a-zA-Z0-9]/g, "") || "jpg";
  const path = `${client.id}/${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage.from("photos").upload(path, file, {
    contentType: file.type || "image/jpeg",
  });

  if (uploadError) {
    console.error("Photo upload failed:", uploadError.message);
    return;
  }

  await supabase.from("photos").insert({
    client_id: client.id,
    angle,
    note,
    storage_path: path,
  });

  revalidatePath("/dashboard/progress");
}

export async function deletePhoto(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const photoId = String(formData.get("photoId") || "");
  const storagePath = String(formData.get("storagePath") || "");
  if (!photoId) {
    return;
  }

  await supabase.from("photos").delete().eq("id", photoId);
  if (storagePath) {
    await supabase.storage.from("photos").remove([storagePath]);
  }

  revalidatePath("/dashboard/progress");
}
