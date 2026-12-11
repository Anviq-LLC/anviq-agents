import type { MemoryDocument } from "@anviq/contracts";
import { buildMemoryGraph, GRAPH_MAX_NODES, layoutGraph } from "@anviq/contracts";
import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";

// About a phone's width, so labels keep their size when the panel is narrow.
const WIDTH = 360;
const HEIGHT = 320;

/** Every note as a dot and every link as a line; a click opens the note. */
export default function MemoryGraph({
  docs,
  selectedId,
  onOpen,
}: {
  docs: readonly MemoryDocument[];
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useLingui();
  const { nodes, edges, positions } = useMemo(() => {
    const graph = buildMemoryGraph(docs);
    const kept = [...graph.nodes].sort((a, b) => b.degree - a.degree).slice(0, GRAPH_MAX_NODES);
    const ids = new Set(kept.map((node) => node.id));
    const shown = graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    const placed = layoutGraph(
      kept.map((node) => node.id),
      shown,
      WIDTH,
      HEIGHT,
    );
    return { nodes: kept, edges: shown, positions: new Map(placed.map((p) => [p.id, p])) };
  }, [docs]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG cannot be a fieldset
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="group"
      aria-label={t`Note graph`}
      className="h-auto w-full rounded-lg bg-muted/50"
      data-testid="memory-graph"
    >
      {edges.map((edge) => {
        const from = positions.get(edge.from);
        const to = positions.get(edge.to);
        return from && to ? (
          <line
            key={`${edge.from}>${edge.to}`}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            className="stroke-border"
            strokeWidth={1}
          />
        ) : null;
      })}
      {nodes.map((node) => {
        const at = positions.get(node.id);
        if (!at) return null;
        const selected = node.id === selectedId;
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a button element
          <g
            key={node.id}
            role="button"
            tabIndex={0}
            aria-label={node.title}
            className="cursor-pointer outline-none focus-visible:[&>circle]:stroke-primary"
            onClick={() => onOpen(node.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpen(node.id);
              }
            }}
          >
            <circle
              cx={at.x}
              cy={at.y}
              r={4 + Math.min(node.degree, 8)}
              className={selected ? "fill-primary" : "fill-muted-foreground"}
              strokeWidth={2}
            />
            <text
              x={at.x}
              y={at.y - 8 - Math.min(node.degree, 8)}
              textAnchor="middle"
              // off-scale: graph labels sit between nodes and must stay small
              className="fill-foreground text-[10px]"
            >
              {node.title.length > 18 ? `${node.title.slice(0, 17)}…` : node.title}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
