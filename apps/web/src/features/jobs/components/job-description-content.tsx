"use client";

import React from "react";
import { parseJobDescriptionBlocks } from "../utils/job-description";
import { cn } from "@/lib/utils";

interface JobDescriptionContentProps {
  description: string;
  className?: string;
}

export function JobDescriptionContent({
  description,
  className,
}: JobDescriptionContentProps) {
  const blocks = parseJobDescriptionBlocks(description);

  if (blocks.length === 0) {
    return (
      <p className="text-xs font-semibold text-foreground-muted italic">
        No description provided.
      </p>
    );
  }

  return (
    <div className={cn("space-y-3 max-w-3xl", className)}>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          return (
            <h4
              key={index}
              className="text-[11px] font-black uppercase tracking-wider text-foreground pt-2 first:pt-0"
            >
              {block.text}
            </h4>
          );
        }

        if (block.type === "bullets") {
          return (
            <ul key={index} className="space-y-1.5">
              {block.items.map((item, itemIdx) => (
                <li
                  key={itemIdx}
                  className="flex gap-2 text-xs font-semibold text-foreground-secondary leading-relaxed"
                >
                  <span className="text-primary font-black shrink-0">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === "numbered") {
          return (
            <ol
              key={index}
              className="space-y-1.5 list-decimal list-inside text-xs font-semibold text-foreground-secondary leading-relaxed"
            >
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>{item}</li>
              ))}
            </ol>
          );
        }

        return (
          <p
            key={index}
            className="text-xs font-semibold text-foreground-secondary leading-relaxed whitespace-pre-line"
          >
            {block.text}
          </p>
        );
      })}
    </div>
  );
}
