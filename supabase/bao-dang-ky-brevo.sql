-- Báo email cho chủ VitalFit mỗi khi có người gửi form "Liên kết" ở trang chủ (bảng partner_requests).
-- Gửi qua Brevo API bằng pg_net. Khóa và địa chỉ email nằm trong Supabase Vault, KHÔNG nằm trong repo công khai.
--
-- Trước khi chạy file này, chủ dự án tự tạo 3 secret trong Supabase (SQL Editor), thay giá trị trong ngoặc:
--   select vault.create_secret('<API key Brevo, dạng xkeysib-...>', 'brevo_api_key');
--   select vault.create_secret('<email người gửi đã xác minh trong Brevo>', 'notify_sender');
--   select vault.create_secret('<email nhận thông báo>', 'notify_email');
-- Đổi giá trị sau này: select vault.update_secret((select id from vault.secrets where name='brevo_api_key'), '<giá trị mới>');

create extension if not exists pg_net;

create or replace function public.notify_partner_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text; s text; t text;
  kinds jsonb := '{"gym":"Phòng tập","pt":"PT","gymer":"Gymer"}';
  html text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'brevo_api_key';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'notify_sender';
  select decrypted_secret into t from vault.decrypted_secrets where name = 'notify_email';
  if k is null or s is null or t is null then return new; end if;
  html := '<h2>Đăng ký mới trên VitalFit</h2><p><b>Loại:</b> ' || coalesce(kinds->>new.kind, new.kind, '') ||
    '<br><b>Tên:</b> ' || replace(replace(coalesce(new.name,''),'<','&lt;'),'>','&gt;') ||
    '<br><b>SĐT/Zalo:</b> ' || replace(replace(coalesce(new.phone,''),'<','&lt;'),'>','&gt;') ||
    '<br><b>Khu vực:</b> ' || replace(replace(coalesce(new.area,''),'<','&lt;'),'>','&gt;') ||
    '<br><b>Lời nhắn:</b> ' || replace(replace(coalesce(new.message,''),'<','&lt;'),'>','&gt;') ||
    '</p><p><a href="https://thethinkerstudio.github.io/vitalfit/admin.html">Mở trang quản lý</a></p>';
  perform net.http_post(
    url := 'https://api.brevo.com/v3/smtp/email',
    headers := jsonb_build_object('api-key', k, 'Content-Type', 'application/json', 'accept', 'application/json'),
    body := jsonb_build_object(
      'sender', jsonb_build_object('email', s, 'name', 'VitalFit'),
      'to', jsonb_build_array(jsonb_build_object('email', t)),
      'subject', 'VitalFit: đăng ký mới (' || coalesce(kinds->>new.kind, new.kind, '') || ') - ' || left(coalesce(new.name,''), 60),
      'htmlContent', html));
  return new;
exception when others then
  -- Không bao giờ chặn việc lưu form chỉ vì gửi mail lỗi.
  return new;
end;
$$;
revoke all on function public.notify_partner_request() from public, anon, authenticated;

drop trigger if exists partner_request_notify on public.partner_requests;
create trigger partner_request_notify after insert on public.partner_requests
  for each row execute function public.notify_partner_request();

-- Cách dễ hơn: admin lưu 3 giá trị trên ở trang quản lý → tab "Cài đặt email" (gọi 2 hàm dưới đây).
create or replace function public.admin_set_notify(p_api_key text, p_sender text, p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if not public.is_app_admin() then raise exception 'Chỉ quản trị viên được đổi cài đặt'; end if;
  for r in select * from (values ('brevo_api_key', p_api_key), ('notify_sender', p_sender), ('notify_email', p_email)) v(n, val) loop
    if coalesce(trim(r.val), '') = '' then continue; end if;
    if exists (select 1 from vault.secrets where name = r.n) then
      perform vault.update_secret((select id from vault.secrets where name = r.n), trim(r.val));
    else
      perform vault.create_secret(trim(r.val), r.n);
    end if;
  end loop;
end;
$$;
create or replace function public.admin_notify_status()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_app_admin() then raise exception 'Chỉ quản trị viên'; end if;
  return jsonb_build_object(
    'key', exists (select 1 from vault.secrets where name = 'brevo_api_key'),
    'sender', (select decrypted_secret from vault.decrypted_secrets where name = 'notify_sender'),
    'email', (select decrypted_secret from vault.decrypted_secrets where name = 'notify_email'));
end;
$$;
revoke all on function public.admin_set_notify(text,text,text), public.admin_notify_status() from public, anon;
grant execute on function public.admin_set_notify(text,text,text), public.admin_notify_status() to authenticated;
