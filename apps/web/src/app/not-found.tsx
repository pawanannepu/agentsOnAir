import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/brand/status-screen";
import { RequestedPath } from "@/components/brand/requested-path";

export const metadata: Metadata = {
  title: "Page not found",
};

export default function NotFound() {
  return (
    <StatusScreen
      code="404"
      eyebrow="Signal lost / 404"
      title="We lost the signal."
      description="Nothing is broadcasting on this channel. The page moved, the link is stale, or it never went on air."
      detail={<RequestedPath />}
      actions={
        <>
          <Button asChild className="h-10 px-5">
            <Link href="/">
              <ArrowLeft className="h-4 w-4" />
              Back to the console
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-10 px-5">
            <Link href="/tasks">
              <Terminal className="h-4 w-4" />
              Open tasks
            </Link>
          </Button>
        </>
      }
    />
  );
}
