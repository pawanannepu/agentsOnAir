"use client";

import * as React from "react";
import Link from "next/link";
import { RotateCcw, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "./status-screen";

export interface ErrorScreenProps {
  error: Error & { digest?: string };
  reset: () => void;
  fullScreen?: boolean;
}

/** Shared error boundary UI: the mascot alarmed, a retry and a way home. */
export function ErrorScreen({
  error,
  reset,
  fullScreen = true,
}: ErrorScreenProps) {
  React.useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <StatusScreen
      code="500"
      mood="alarmed"
      fullScreen={fullScreen}
      eyebrow="Dead air / 500"
      title="Something went off air."
      description="This screen hit an error while rendering. Try again; if it keeps happening, the digest below helps trace it in the engine logs."
      detail={error.digest ? `digest ${error.digest}` : undefined}
      actions={
        <>
          <Button className="h-10 px-5" onClick={() => reset()}>
            <RotateCcw className="h-4 w-4" />
            Try again
          </Button>
          <Button asChild variant="outline" className="h-10 px-5">
            <Link href="/">
              <ArrowLeft className="h-4 w-4" />
              Back to the console
            </Link>
          </Button>
        </>
      }
    />
  );
}
