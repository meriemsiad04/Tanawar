/**
 * GET /admin/study-rooms/analytics (StudyAnalytics in docs/study-with-me-admin.md).
 * Days and hours are in Africa/Algiers. A sitting is cut at every midnight and every 2-hour band boundary, so each
 * slice lands in exactly one (day, weekday, band). Algeria has no daylight saving, so local timestamps can be
 * compared and stepped as plain timestamps.
 */
import { TIME_ZONE } from "../sessions/attendance.js";
import { ROOM_STATUS_SQL, serverTime } from "./rooms.js";

const WEEKS = 12;
/** The widest window any chart needs: the last 12 Monday weeks (up to 6 days before the first Monday). */
const LONGEST = WEEKS * 7 + 6;

/**
 * One row per (sitting, 2-hour slice) from the first day of the widest window: local day, weekday 0 = Monday,
 * band 0..11, seconds. Open sittings count up to now() (study_sittings_effective already ends silent ones).
 */
const SLICES = `
  slices as (
    select s.id as sitting_id, s.room_id, s.student_id, bs::date as day, extract(isodow from bs)::int - 1 as dow,
           (extract(hour from bs)::int / 2) as band,
           extract(epoch from least(b, bs + interval '2 hours') - greatest(a, bs))::float8 as seconds
      from (select id, room_id, student_id, joined_at at time zone $1 as a, coalesce(left_at, now()) at time zone $1 as b
              from study_sittings_effective
             where coalesce(left_at, now()) > (select first_day from bounds)::timestamp at time zone $1) s
     cross join lateral generate_series(
            date_trunc('day', s.a) + (extract(hour from s.a)::int / 2) * interval '2 hours', s.b, interval '2 hours') bs
     where least(b, bs + interval '2 hours') > greatest(a, bs)
       and bs::date >= (select first_day from bounds))`;

export async function getAnalytics(db, days) {
  const q = (sql, params = []) => db.query(sql, [TIME_ZONE, ...params]).then((r) => r.rows);
  const bounds = `bounds as (select (now() at time zone $1)::date as today, (now() at time zone $1)::date - ${LONGEST - 1} as first_day)`;
  const since = `((select today from bounds) - ($2::int - 1))`;
  const base = `with ${bounds}, ${SLICES}`;

  const [hours, daily, weekly, periods, sittings, avgByDay, top] = await Promise.all([
    q(
      `${base}
       select to_char(d, 'YYYY-MM-DD') as date, floor(coalesce(sum(sl.seconds), 0))::float8 as seconds
         from generate_series((${since})::timestamp, (select today from bounds)::timestamp, interval '1 day') d
         left join slices sl on sl.day = d::date group by d order by d`,
      [days],
    ),
    q(
      `${base}
       select to_char(d, 'YYYY-MM-DD') as date, count(distinct sl.student_id)::int as students
         from generate_series((${since})::timestamp, (select today from bounds)::timestamp, interval '1 day') d
         left join slices sl on sl.day = d::date group by d order by d`,
      [days],
    ),
    q(
      `${base}
       select to_char(w, 'YYYY-MM-DD') as "weekStart", count(distinct sl.student_id)::int as students
         from generate_series(date_trunc('week', (select today from bounds)::timestamp) - interval '${(WEEKS - 1) * 7} days',
                              date_trunc('week', (select today from bounds)::timestamp), interval '7 days') w
         left join slices sl on sl.day >= w::date and sl.day < w::date + 7 group by w order by w`,
    ),
    q(
      `${base}
       select dow, band, floor(sum(seconds))::float8 as seconds from slices where day >= ${since} group by dow, band`,
      [days],
    ),
    q(
      // Sittings that started in the window: how many, and how long on average.
      `with ${bounds}
       select count(*)::int as sittings,
              floor(coalesce(avg(extract(epoch from coalesce(left_at, now()) - joined_at)), 0))::float8 as average
         from study_sittings_effective
        where (joined_at at time zone $1)::date >= ${since}`,
      [days],
    ),
    q(
      `with ${bounds}
       select to_char(d, 'YYYY-MM-DD') as date,
              floor(coalesce(avg(extract(epoch from coalesce(s.left_at, now()) - s.joined_at)), 0))::float8 as seconds
         from generate_series((${since})::timestamp, (select today from bounds)::timestamp, interval '1 day') d
         left join study_sittings_effective s on (s.joined_at at time zone $1)::date = d::date group by d order by d`,
      [days],
    ),
    q(
      `${base}
       select x.public_id as id, x.title, x.module, x.status, x.seconds, x.students
         from (select r.public_id, r.title, m.name as module, ${ROOM_STATUS_SQL} as status,
                      floor(sum(sl.seconds))::float8 as seconds, count(distinct sl.student_id)::int as students
                 from slices sl
                 join study_rooms r on r.id = sl.room_id
                 join modules m on m.id = r.module_id
                 left join (select room_id, count(*) as active_count from study_sittings_effective where is_open group by room_id) a
                        on a.room_id = r.id
                where sl.day >= ${since}
                group by r.id, m.name, a.active_count) x
        order by x.seconds desc, x.title limit 6`,
      [days],
    ),
  ]);

  const grid = Array.from({ length: 7 }, () => Array(12).fill(0));
  for (const p of periods) grid[p.dow][p.band] = p.seconds;

  return {
    serverTime: await serverTime(db),
    days,
    hours,
    dailyActive: daily,
    weeklyActive: weekly,
    periods: grid,
    averageSittingSeconds: sittings[0].average,
    sittings: sittings[0].sittings,
    averageByDay: avgByDay,
    topRooms: top,
  };
}
