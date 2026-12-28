"use client"

import { useLayoutEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import {
  formatWhen,
  openBlockers,
  stepState,
  type Graph,
  type StepState,
} from "@/lib/graph"
import { layoutMap, NODE_HEIGHT, NODE_WIDTH } from "@/lib/map-layout"
import { cn } from "@/lib/utils"

const LOOK: Record<StepState, string> = {
  ready:
    "bg-primary font-bold text-primary-foreground hover:bg-primary hover:text-primary-foreground",
  ask: "border-dashed",
  done: "border-border text-muted-foreground hover:text-muted-foreground",
  blocked: "",
  later: "",
}

function caption(g: Graph, id: string, state: StepState) {
  switch (state) {
    case "ask":
      return "Not asked yet"
    case "ready":
      return "Could do today"
    case "done":
      return "Done"
    case "later":
      return formatWhen(g.nodes[id].w!)
    case "blocked":
      return `Blocked by ${openBlockers(g, id).length}`
  }
}

export function StepMap({
  graph,
  now,
  current,
  onPick,
}: {
  graph: Graph
  now: number
  current?: string
  onPick?: (id: string) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const { width, height, nodes, edges } = layoutMap(graph)

  // Start centred, then leave the user's scroll position alone.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && !el.scrollLeft)
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
  }, [width])

  return (
    <div ref={scroller} className="overflow-x-auto pt-1.5 pb-4">
      <div className="relative mx-auto" style={{ width, height }}>
        <svg
          width={width}
          height={height}
          aria-hidden="true"
          className="absolute inset-0 overflow-visible"
        >
          <defs>
            <marker
              id="arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0 0L10 5L0 10z" className="fill-border" />
            </marker>
          </defs>
          {edges.map((e) => (
            <path
              key={e.id}
              d={e.d}
              markerEnd="url(#arrow)"
              className="fill-none stroke-border stroke-2"
            />
          ))}
        </svg>
        {nodes.map(({ id, left, top }) => {
          const state = stepState(graph, id, now)
          const props = {
            style: { left, top, width: NODE_WIDTH, height: NODE_HEIGHT },
            className: cn(
              "absolute flex flex-col transition-none items-start justify-between rounded-md border-2 border-foreground px-2.5 py-[7px] text-left text-[15px] leading-tight font-normal",
              LOOK[state],
              id === current &&
                "outline-4 outline-offset-2 outline-foreground outline-solid"
            ),
            children: (
              <>
                <span
                  className={cn(
                    "line-clamp-2 wrap-anywhere",
                    state === "done" && "line-through"
                  )}
                >
                  {graph.nodes[id].t}
                </span>
                <span
                  className={cn(
                    "text-[13px]",
                    state !== "ready" && "text-muted-foreground"
                  )}
                >
                  {caption(graph, id, state)}
                </span>
              </>
            ),
          }
          return onPick ? (
            <Button
              key={id}
              variant="outline"
              aria-current={id === current || undefined}
              onClick={() => onPick(id)}
              {...props}
            />
          ) : (
            <div key={id} {...props} />
          )
        })}
      </div>
    </div>
  )
}
