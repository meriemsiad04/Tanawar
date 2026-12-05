import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { validateRatingInput } from "./validateRating.js";

/** Return rating statistics and reviews for the signed-in student. */
export async function getMyRating(user) {
  const stats = await queryOne(
    `select
       coalesce(round(avg(value)::numeric, 1), 0) as average,
       count(*)::int as count,
       count(*) filter (where value = 5)::int as five,
       count(*) filter (where value = 4)::int as four,
       count(*) filter (where value = 3)::int as three,
       count(*) filter (where value = 2)::int as two,
       count(*) filter (where value = 1)::int as one
     from student_ratings
     where rated_id = $1`,
    [user.id],
  );

  const result = await query(
    `select
       r.rater_id::text as id,
       r.value::int as rating,
       r.comment,
       u.full_name as author,
       r.created_at as "createdAt"
     from student_ratings r
     join users u on u.id = r.rater_id
     where r.rated_id = $1
     order by r.created_at desc, r.rater_id`,
    [user.id],
  );

  return {
    average: Number(stats.average),
    count: Number(stats.count),
    distribution: {
      5: Number(stats.five),
      4: Number(stats.four),
      3: Number(stats.three),
      2: Number(stats.two),
      1: Number(stats.one),
    },
    reviews: result.rows,
  };
}

/** Validate and save a rating for another student. */
export async function rateStudent(user, publicId, body) {
  const { value, comment } = validateRatingInput(body);

  const student = await queryOne(
    `select id
       from users
      where public_id::text = $1
        and role = 'student'
        and status = 'active'
        and verification_status = 'approved'
        and deleted_at is null
      limit 1`,
    [publicId],
  );

  if (!student) {
    throw new HttpError(404, "NOT_FOUND", "Student not found.");
  }

  if (String(student.id) === String(user.id)) {
    throw new HttpError(422, "VALIDATION_ERROR", "You cannot rate yourself.");
  }

      const result = await queryOne(
    "select * from rate_student($1, $2, $3, $4)",
    [user.id, student.id, value, comment],
  );
  return {
    rating: Number(result.rating),
    ratingCount: Number(result.rating_count),
  };
}

