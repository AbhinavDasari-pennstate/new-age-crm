import { fixtureSql, namedIds } from "./fixture";
import type { Model } from "./model";
import { OPS } from "./model";
import { MOVES, TEMPLATES, apiExpectation, expectation, hasMfaRule, moveExpectation, principals } from "./oracle";
import { GENERATED_SQL_BANNER, modelHash, sqlString } from "./sql-seed";

export type Matrix = { sql: string; assertions: number };

// The pgTAP matrix: every principal against every table for select, insert, update and delete.
// A principal is a role (and for staff an authentication level) acting through the same path an
// api function takes: the app_owner role with the caller's JWT claims, so RLS is forced.
export function generateMatrix(model: Model): Matrix {
  const tables = model.tables;
  const lines: string[] = [];
  const asserts: string[] = [];
  for (const t of tables) {
    const mfa = hasMfaRule(t);
    for (const p of principals()) {
      // Staff at aal1 only matter on a table where a rule asks for aal2.
      const aal1 = p.label.endsWith(" aal1");
      if (aal1 && !mfa) continue;
      for (const op of OPS) {
        // An operation nobody may do is refused whatever the second factor: the aal2 assertion covers it.
        if (aal1 && t.ops[op].terms.every((term) => term.type === "none")) continue;
        const e = expectation(model, p, t, op);
        asserts.push(`select is(pg_temp.matrix_run(${sqlString(p.label)}, ${sqlString(t.name)}, ${sqlString(op)}), ${sqlString(e.expected)}, ${sqlString(`${p.label}: ${op} ${t.name}`)});`);
      }
    }
  }
  // Moving a lead across owner, team and stage, and creating one for someone else (R1-M3 follow-up 1).
  const leadsTable = tables.find((t) => t.name === "leads");
  if (leadsTable) {
    for (const p of principals()) {
      if (p.label.endsWith(" aal1")) continue;
      for (const move of MOVES) {
        asserts.push(`select is(pg_temp.matrix_run(${sqlString(p.label)}, 'leads', ${sqlString(move.name)}), ${sqlString(moveExpectation(model, p, move))}, ${sqlString(`${p.label}: ${move.name} leads`)});`);
      }
    }
  }
  // The same principals through the exposed surface: the authenticated (or anon) role calling the api functions.
  for (const p of principals()) {
    const e = apiExpectation(model, p);
    asserts.push(`select is(pg_temp.matrix_api(${sqlString(p.label)}, 'whoami'), ${sqlString(e.whoami)}, ${sqlString(`${p.label}: api.whoami`)});`);
    asserts.push(`select is(pg_temp.matrix_api(${sqlString(p.label)}, 'list_leads'), ${sqlString(e.listLeads)}, ${sqlString(`${p.label}: api.list_leads`)});`);
  }
  // Structural assertions before the matrix proper.
  const structural = 3;
  const total = asserts.length + structural;

  lines.push(
    GENERATED_SQL_BANNER,
    `-- model sha256: ${modelHash(model)}`,
    "-- Every principal against every R1, R2 and R3 table for select, insert, update and delete (blueprint 4.5 item 9).",
    "-- Each statement runs as app_owner (the role api functions run as, RLS forced) with the principal's",
    "-- JWT claims. Insert, update and delete are rolled back inside matrix_run, so assertions do not interfere.",
    "begin;",
    `select plan(${total});`,
    `select diag('rls_matrix_r3: ${asserts.length} matrix assertions, ${tables.length} tables, ${principals().length} principals');`,
    "",
    "-- The world the matrix runs in: two colleges, two teams, seven leads and the people around them.",
    // The matrix supplies its own register and templates with fixed IDs.
    "alter table app.settings disable trigger seed_college;",
    fixtureSql(),
    "alter table app.settings enable trigger seed_college;",
    "create temp table matrix_names (id uuid primary key, label text not null);",
    "insert into matrix_names (id, label) values",
    namedIds().map(([id, label]) => `  (${sqlString(id)}, ${sqlString(label)})`).join(",\n") + ";",
    "",
    "create temp table matrix_ids (name text primary key, id uuid not null);",
    "insert into matrix_ids select 'role:' || code, id from app.roles;",
    "insert into matrix_ids select 'perm:' || code, id from app.permissions;",
    "grant select on matrix_ids to public;",
    "",
    "create temp table matrix_principal (label text primary key, sub uuid, aal text);",
    "insert into matrix_principal (label, sub, aal) values",
    principals().map((p) => `  (${sqlString(p.label)}, ${p.sub ? sqlString(p.sub) : "null"}, ${p.aal ? sqlString(p.aal) : "null"})`).join(",\n") + ";",
    "",
    "create temp table matrix_stmt (tbl text not null, op text not null, mode text not null, stmt text not null, primary key (tbl, op));",
    "insert into matrix_stmt (tbl, op, mode, stmt) values"
  );
  const stmts: string[] = [];
  for (const t of tables) {
    const tpl = TEMPLATES[t.name];
    if (!tpl) throw new Error(`no statement template for table ${t.name}`);
    stmts.push(`  (${sqlString(t.name)}, 'select', ${sqlString(tpl.selectMode)}, ${sqlString(tpl.selectSql)})`);
    stmts.push(`  (${sqlString(t.name)}, 'insert', 'insert', ${sqlString(tpl.insertSql)})`);
    stmts.push(`  (${sqlString(t.name)}, 'update', 'rows', ${sqlString(tpl.updateSql)})`);
    stmts.push(`  (${sqlString(t.name)}, 'delete', 'rows', ${sqlString(tpl.deleteSql)})`);
  }
  for (const move of MOVES) stmts.push(`  ('leads', ${sqlString(move.name)}, ${move.kind === "insert" ? "'insert'" : "'rows'"}, ${sqlString(move.sql)})`);
  lines.push(stmts.join(",\n") + ";", "");

  lines.push(
    "-- Run one statement as one principal. Returns the ids it can see (as labels), a row count, or",
    "-- 'allowed' / 'denied' for an insert. A statement that changes data is undone before it returns.",
    "create function pg_temp.matrix_run(p_principal text, p_table text, p_op text) returns text",
    "language plpgsql as $fn$",
    "declare",
    "  v_sub uuid; v_aal text; v_mode text; v_sql text;",
    "  v_claims jsonb; v_ids uuid[]; v_n bigint := 0; v_out text; v_state text; v_msg text;",
    "begin",
    "  select sub, aal into v_sub, v_aal from pg_temp.matrix_principal where label = p_principal;",
    "  select mode, stmt into v_mode, v_sql from pg_temp.matrix_stmt where tbl = p_table and op = p_op;",
    "  if v_mode is null then raise exception 'matrix: no statement for % %', p_table, p_op; end if;",
    "  v_claims := jsonb_build_object('role', case when v_sub is null then 'anon' else 'authenticated' end);",
    "  if v_sub is not null then v_claims := v_claims || jsonb_build_object('sub', v_sub); end if;",
    "  if v_aal is not null then v_claims := v_claims || jsonb_build_object('aal', v_aal); end if;",
    "  perform set_config('request.jwt.claims', v_claims::text, true);",
    "  begin",
    "    set local role app_owner;",
    "    if v_mode in ('ids', 'count', 'any') then",
    "      execute 'select coalesce(array_agg(x), ''{}''::uuid[]) from (' || v_sql || ') s(x)' into v_ids;",
    "    else",
    "      execute v_sql;",
    "      get diagnostics v_n = row_count;",
    "    end if;",
    "    raise exception '__matrix_rollback__' using errcode = 'P0001';",
    "  exception when others then",
    "    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;",
    "    if not (v_state = 'P0001' and v_msg = '__matrix_rollback__') then",
    "      v_out := case when v_state = '42501' and v_msg like 'new row violates row-level security policy%' then 'denied'",
    "                    else 'error:' || v_state || ':' || v_msg end;",
    "    end if;",
    "  end;",
    "  perform set_config('request.jwt.claims', '', true);",
    "  if v_out is not null then return v_out; end if;",
    "  if v_mode = 'ids' then",
    "    return coalesce((select string_agg(coalesce(n.label, i::text), ',' order by coalesce(n.label, i::text) collate \"C\")",
    "                     from unnest(v_ids) as i left join pg_temp.matrix_names n on n.id = i), '');",
    "  elsif v_mode = 'count' then",
    "    return coalesce(cardinality(v_ids), 0)::text;",
    "  elsif v_mode = 'any' then",
    "    return case when coalesce(cardinality(v_ids), 0) > 0 then 'some' else 'none' end;",
    "  elsif v_mode = 'insert' then",
    "    return case when v_n = 1 then 'allowed' else 'rows:' || v_n end;",
    "  end if;",
    "  return 'rows:' || v_n;",
    "end",
    "$fn$;",
    ""
  );

  lines.push(
    "-- The same, through the exposed schema: the client role (authenticated, or anon without a token) calls an api function.",
    "create function pg_temp.matrix_api(p_principal text, p_fn text) returns text",
    "language plpgsql as $fn$",
    "declare",
    "  v_sub uuid; v_aal text; v_role text; v_claims jsonb; v_ids uuid[] := '{}'; v_kind text; v_state text; v_msg text; v_out text;",
    "begin",
    "  select sub, aal into v_sub, v_aal from pg_temp.matrix_principal where label = p_principal;",
    "  v_role := case when v_sub is null then 'anon' else 'authenticated' end;",
    "  v_claims := jsonb_build_object('role', v_role);",
    "  if v_sub is not null then v_claims := v_claims || jsonb_build_object('sub', v_sub); end if;",
    "  if v_aal is not null then v_claims := v_claims || jsonb_build_object('aal', v_aal); end if;",
    "  perform set_config('request.jwt.claims', v_claims::text, true);",
    "  begin",
    "    execute format('set local role %I', v_role);",
    "    if p_fn = 'list_leads' then",
    "      select coalesce(array_agg(x.id), '{}'::uuid[]) into v_ids from api.list_leads(500, 0) x;",
    "    else",
    "      -- a query, not an assignment: plpgsql reuses a cached simple expression without checking EXECUTE again",
    "      select api.whoami() ->> 'kind' into v_kind;",
    "    end if;",
    "    raise exception '__matrix_rollback__' using errcode = 'P0001';",
    "  exception when others then",
    "    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;",
    "    if not (v_state = 'P0001' and v_msg = '__matrix_rollback__') then",
    "      v_out := case when v_state = '42501' then 'denied' else 'error:' || v_state || ':' || v_msg end;",
    "    end if;",
    "  end;",
    "  perform set_config('request.jwt.claims', '', true);",
    "  if v_out is not null then return v_out; end if;",
    "  if p_fn = 'whoami' then return v_kind; end if;",
    "  return coalesce((select string_agg(coalesce(n.label, i::text), ',' order by coalesce(n.label, i::text) collate \"C\")",
    "                   from unnest(v_ids) as i left join pg_temp.matrix_names n on n.id = i), '');",
    "end",
    "$fn$;",
    ""
  );

  lines.push(
    "-- Structure: the fixture is what the oracle assumed, and no table of the access model is missing from the matrix.",
    "select is((select count(*) from app.leads)::int, 7, 'fixture: 7 leads');",
    `select is_empty($$ select tablename::text from pg_tables where schemaname = 'app' and tablename <> all (array[${[...tables.map((t) => t.name), "settings"].map(sqlString).join(", ")}]) $$, 'every table in schema app is covered by rbac.yaml');`,
    "select is((select count(*) from app.settings)::int, 1, 'fixture: one settings row');",
    ""
  );
  lines.push(...asserts, "", "select * from finish();", "rollback;", "");
  return { sql: lines.join("\n"), assertions: total };
}
