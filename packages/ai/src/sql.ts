import { sql } from "drizzle-orm";

/** A list of strings as a Postgres text[] (a plain JS array is not bound as an array inside sql``). */
export const textArray = (xs: string[]) => sql`array[${sql.join(xs.map((x) => sql`${x}`), sql`, `)}]::text[]`;
