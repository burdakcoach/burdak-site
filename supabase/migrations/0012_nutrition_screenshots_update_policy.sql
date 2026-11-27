-- Баг: при повторному завантаженні скріну харчування того ж дня
-- /api/upload-nutrition-screenshot робить upsert з onConflict "client_id,date",
-- тобто Postgres виконує INSERT ... ON CONFLICT DO UPDATE. Для 0010 існували
-- лише select/insert/delete політики на nutrition_screenshots, без update —
-- тому будь-яка заміна скріну того ж дня (не перший раз) падала з
-- "new row violates row-level security policy" (виявлено на прикладі
-- Анатолія Піскурського, який спробував замінити сьогоднішній скрін).

create policy "nutrition_screenshots_update" on nutrition_screenshots
  for update using (
    public.is_coach()
    or exists (select 1 from clients c where c.id = nutrition_screenshots.client_id and c.auth_user_id = auth.uid())
  )
  with check (
    public.is_coach()
    or exists (select 1 from clients c where c.id = nutrition_screenshots.client_id and c.auth_user_id = auth.uid())
  );
