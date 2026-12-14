-- Набір даних стенду навантаження (spec лаби 5, критерій 2; ADR-0047).
-- Вантажиться в порожню БД labqueue_load після міграцій. Детермінований:
-- ні random(), ні now() — однаковий на кожному повторі.
--
-- 10 груп lg-01…lg-10 по 50 студентів (ls-<група>-<номер>), 10 викладачів
-- lt-01…lt-10 (викладач i веде заняття групи i), 100 занять по 10 на групу:
-- 9 завершених і 1 відкрите з queue_limit = 30. По 100 записів на заняття,
-- разом 10 000. На відкритому занятті студенти 1–10 стоять у черзі
-- (waiting, seq 91–100) — 100 активних записів; решта — кінцеві статуси.
-- Студент 50 кожної групи без активного запису — для S10/S12.

-- catalog: предмети й лаби як у seed, групи — свої
insert into catalog.subjects (id, name) values
  ('nodejs', 'Node.js'), ('db', 'Бази даних');
insert into catalog.labs (id, subject_id, number, title) values
  ('nodejs-1', 'nodejs', 1, 'Фундамент і структура'),
  ('nodejs-2', 'nodejs', 2, 'Сценарії і БД'),
  ('nodejs-3', 'nodejs', 3, 'Тестування'),
  ('db-1', 'db', 1, 'Нормалізація'),
  ('db-2', 'db', 2, 'Індекси');
insert into catalog.groups (id, name)
select format('lg-%s', lpad(g::text, 2, '0')), format('Група %s', g)
from generate_series(1, 10) g;

-- identity
insert into identity.users (id, name, role, group_id)
select format('lt-%s', lpad(g::text, 2, '0')), format('Викладач %s', g),
  'teacher', null
from generate_series(1, 10) g;
insert into identity.users (id, name, role, group_id)
select format('ls-%s-%s', lpad(g::text, 2, '0'), lpad(n::text, 2, '0')),
  format('Студент %s-%s', g, n), 'student', format('lg-%s', lpad(g::text, 2, '0'))
from generate_series(1, 10) g, generate_series(1, 50) n;

-- sessions: k = 1…9 завершені, k = 10 відкрите; парні k — nodejs, непарні — db
insert into sessions.sessions
  (id, subject_id, group_id, teacher_id, starts_at, room, queue_limit, state)
select md5(format('load-session-%s-%s', g, k))::uuid,
  case when k % 2 = 0 then 'nodejs' else 'db' end,
  format('lg-%s', lpad(g::text, 2, '0')),
  format('lt-%s', lpad(g::text, 2, '0')),
  timestamptz '2026-11-01 10:00:00+02' + (k - 1) * interval '1 day',
  format('ауд. %s', 100 + g),
  30,
  case when k = 10 then 'open' else 'finished' end
from generate_series(1, 10) g, generate_series(1, 10) k;

insert into sessions.session_labs (session_id, lab_id)
select s.id, l.id
from sessions.sessions s
join catalog.labs l on l.subject_id = s.subject_id;

-- queue: по 100 записів на заняття
with slots as (
  select s.id as session_id, s.teacher_id, s.group_id, s.starts_at,
    s.subject_id, s.state, seq,
    (select count(*) from catalog.labs l where l.subject_id = s.subject_id)
      as lab_count
  from sessions.sessions s, generate_series(1, 100) seq
),
planned as (
  select *,
    case
      when state = 'open' and seq > 90 then seq - 90
      else (seq - 1) % 50 + 1
    end as student_no,
    case
      when state = 'open' and seq > 90 then 'waiting'
      when (seq - 1) % 10 < 6 then 'passed'
      when (seq - 1) % 10 < 8 then 'rework'
      when (seq - 1) % 10 = 8 then 'left'
      else 'missed'
    end as status,
    starts_at + seq * interval '3 minutes' as called
  from slots
)
insert into queue.entries
  (id, session_id, teacher_id, student_id, lab_id, status, seq, enqueued_at,
   called_at, started_at, finished_at, score)
select md5(format('load-entry-%s-%s', session_id, seq))::uuid,
  session_id, teacher_id,
  format('ls-%s-%s', substr(group_id, 4), lpad(student_no::text, 2, '0')),
  format('%s-%s', subject_id, (seq - 1) / 50 % lab_count + 1),
  status, seq,
  starts_at + seq * interval '1 minute',
  case when status in ('passed', 'rework') then called end,
  case when status in ('passed', 'rework') then called + interval '1 minute' end,
  case
    when status in ('passed', 'rework')
      then called + interval '1 minute' + (5 + seq % 7) * interval '1 minute'
    when status in ('left', 'missed') then called
  end,
  case when status = 'passed' then 60 + seq % 41 end
from planned;
