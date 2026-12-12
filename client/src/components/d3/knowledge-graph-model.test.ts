import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareKnowledgeGraph,
  filterKnowledgeGraph,
} from "./knowledge-graph-model";
import type { KnowledgeNode, KnowledgeLink } from "./KnowledgeGraph";
const nodes: KnowledgeNode[] = [
  {
    id: "a",
    label: "부서 A",
    type: "department",
    size: 50,
    properties: { petition_count: 10 },
  },
  { id: "b", label: "환불", type: "keyword", size: 10 },
  { id: "c", label: "규정", type: "regulation", size: 12 },
];
const links: KnowledgeLink[] = [
  { source: "a", target: "b", type: "contains", strength: 0.8 },
  { source: "b", target: "c", type: "regulated_by", strength: 0.4 },
  { source: "a", target: "c", type: "relates_to", strength: 0 },
];
test("simulation copies cannot corrupt API query-cache nodes or object endpoints", () => {
  const input = structuredClone(nodes);
  input.forEach(Object.freeze);
  const objectLink = { ...links[0], source: input[0] };
  const result = prepareKnowledgeGraph(input, [objectLink]);
  result.nodes[0].x = 123;
  result.nodes[0].properties!.petition_count = 999;
  result.links[0].source = result.nodes[0];
  assert.equal(input[0].x, undefined);
  assert.equal(input[0].properties!.petition_count, 10);
  assert.equal(objectLink.source, input[0]);
});
test("invalid and repeated graph records do not create broken D3 forces", () => {
  const result = prepareKnowledgeGraph(
    [...nodes, nodes[0]],
    [
      ...links,
      links[0],
      { ...links[0], source: "absent" },
      { ...links[0], target: "a" },
      { ...links[0], type: "handles", strength: NaN },
    ],
  );
  assert.equal(result.nodes.length, 3);
  assert.equal(result.links.length, 4);
  assert.ok(result.links.every((l) => Number.isFinite(l.strength)));
});
test("type and strength filters remove only eligible connections and retain zero at zero threshold", () => {
  const graph = prepareKnowledgeGraph(nodes, links);
  assert.equal(
    filterKnowledgeGraph(graph, ["department", "keyword", "regulation"], 0)
      .links.length,
    3,
  );
  const filtered = filterKnowledgeGraph(graph, ["department", "keyword"], 0.5);
  assert.deepEqual(
    filtered.nodes.map((n) => n.id),
    ["a", "b"],
  );
  assert.equal(filtered.links.length, 1);
  assert.equal(filterKnowledgeGraph(graph, [], 0).nodes.length, 0);
});
test("focus shows incident relations instead of implying a relation between neighbors", () => {
  const result = filterKnowledgeGraph(
    prepareKnowledgeGraph(nodes, links),
    ["department", "keyword", "regulation"],
    0,
    "a",
  );
  assert.equal(result.nodes.length, 3);
  assert.equal(result.links.length, 2);
  assert.ok(result.links.every((l) => l.source === "a" || l.target === "a"));
});
