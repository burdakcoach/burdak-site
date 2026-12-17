-- Дозволяємо клієнту самому вносити власні заміри антропометрії
-- (раніше писати в measurements міг лише тренер — "measurements_write").
-- Потрібні і insert, і update: клієнт може захотіти виправити сьогоднішній
-- замір тим самим шляхом, яким ми вже ловили баг з nutrition_screenshots —
-- upsert з onConflict на (client_id, date) виконує update, якщо рядок
-- за цю дату вже є, а без update-політики RLS такий apsert впаде.

create policy "measurements_client_insert" on measurements
  for insert with check (
    exists (select 1 from clients c where c.id = measurements.client_id and c.auth_user_id = auth.uid())
  );

create policy "measurements_client_update" on measurements
  for update using (
    exists (select 1 from clients c where c.id = measurements.client_id and c.auth_user_id = auth.uid())
  )
  with check (
    exists (select 1 from clients c where c.id = measurements.client_id and c.auth_user_id = auth.uid())
  );
