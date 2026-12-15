import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const shell = readFileSync("src/components/layout/app-shell-client.tsx", "utf8");

test("menu lateral recarrega a empresa ativa ao navegar entre modulos", () => {
  assert.match(shell, /const navigateFromSidebar/);
  assert.match(shell, /window\.location\.assign\(href\)/);
  assert.match(shell, /prefetch=\{false\}/);
  assert.match(shell, /onClick=\{\(event\) => navigateFromSidebar\(event, item\.href\)\}/);
});

test("transportadoras recebem apenas os atalhos da operacao de transporte", () => {
  const block = shell.split("const transportNav = [")[1]?.split("const nav = [")[0];
  assert.ok(block);
  assert.deepEqual(Array.from(block.matchAll(/href: "([^"]+)"/g), (match) => match[1]), [
    "/transporte/viagens",
    "/fiscal/emissao-cte",
    "/cadastros/clientes",
    "/transporte/frota",
    "/transporte/motoristas"
  ]);
  assert.match(shell, /activeCompanySegment === "transportadora" \? transportNav : nav/);
});
