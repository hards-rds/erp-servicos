import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("CT-e submission is unique per company/trip and fiscal writes require the server role", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated;
      create role anon;
      create role service_role bypassrls;
      create function public.company_match(integer) returns boolean language sql as $$ select $1 = 1 $$;
      create function public.app_has_permission(text,text) returns boolean language sql as $$ select $1 = 'fiscal.cte' and $2 = 'visualizar' and current_setting('app.fiscal', true) = 'on' $$;
      create table public.cte_documents (id int primary key, company_id int, trip_id int, environment text, status text, access_key text);
      alter table public.cte_documents enable row level security;
      create policy cte_documents_company_access on public.cte_documents for all to authenticated using (company_match(company_id));
      grant all on public.cte_documents to authenticated, anon;
      insert into public.cte_documents values (1,1,1,'homologacao','validado',null), (2,1,1,'homologacao','validado',null), (3,2,1,'homologacao','validado',null);
    `);
    await db.exec(readFileSync(new URL("../supabase/migrations/20261215211603_cte_mg_homologacao.sql", import.meta.url), "utf8"));
    await db.exec("set role authenticated; set app.fiscal = 'off'");
    assert.equal((await db.query("select id from cte_documents")).rows.length, 0);
    await db.exec("set app.fiscal = 'on'");
    assert.deepEqual((await db.query("select id from cte_documents order by id")).rows, [{ id: 1 }, { id: 2 }]);
    await assert.rejects(db.exec("update cte_documents set status='autorizado' where id=1"), /permission denied/);
    await db.exec("reset role; set role service_role; update cte_documents set status='enfileirado', access_key='key1' where id=1");
    await assert.rejects(db.exec("update cte_documents set status='enfileirado', access_key='key2' where id=2"), /cte_documents_one_submission_per_trip/);
    await db.exec("update cte_documents set status='enfileirado', access_key='key3' where id=3");
  } finally {
    await db.close();
  }
});
