import { useTimeout } from "@anviq/chat-ui/hooks";
import { buildMobileServerLink } from "@anviq/contracts";
import { encodeQrMatrix } from "@anviq/core";
import { Button } from "@anviq/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check, Copy, QrCode } from "lucide-react";
import { useMemo, useState } from "react";
import { SettingsGroup, SettingsRow } from "./SettingsRows";

const QR_QUIET_ZONE = 4;

function qrSvgPath(size: number, modules: readonly boolean[]): string {
  const parts: string[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (modules[row * size + col]) {
        parts.push(`M${col + QR_QUIET_ZONE},${row + QR_QUIET_ZONE}h1v1h-1z`);
      }
    }
  }
  return parts.join("");
}

/**
 * Shows a QR code and deep link containing only this server's public origin so the mobile app
 * can add the server and proceed to sign-in. Never encodes tokens or credentials.
 */
export function MobileServerLinkSettings({
  origin = typeof window !== "undefined" ? window.location.origin : "",
}: {
  origin?: string;
}) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  useTimeout(() => setCopied(false), copied ? 2_000 : null, copied);

  const link = useMemo(() => buildMobileServerLink(origin), [origin]);
  const qr = useMemo(() => {
    if (!expanded || !link) return null;
    try {
      const matrix = encodeQrMatrix(link);
      return {
        viewBox: matrix.size + QR_QUIET_ZONE * 2,
        path: qrSvgPath(matrix.size, matrix.modules),
      };
    } catch {
      return null;
    }
  }, [expanded, link]);

  if (!link) return null;

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Clipboard may be blocked in non-focused contexts; keep UI quiet.
    }
  }

  return (
    <SettingsGroup title={<Trans>Mobile app</Trans>} data-testid="mobile-server-link">
      <SettingsRow
        label={<Trans>Connect phone</Trans>}
        control={
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="mobile-server-link-toggle"
            onClick={() => setExpanded((open) => !open)}
          >
            <QrCode className="size-3.5" aria-hidden="true" />
            {expanded ? <Trans>Hide QR</Trans> : <Trans>Show QR</Trans>}
          </Button>
        }
      />
      {expanded ? (
        <div
          className="flex flex-col items-center gap-3 px-4 py-4"
          data-testid="mobile-server-link-panel"
        >
          {qr ? (
            <div className="rounded-lg border border-border bg-white p-3 text-black">
              <svg
                role="img"
                aria-label={t`QR code for ${origin}`}
                viewBox={`0 0 ${qr.viewBox} ${qr.viewBox}`}
                width={176}
                height={176}
                shapeRendering="crispEdges"
              >
                <rect width={qr.viewBox} height={qr.viewBox} fill="white" />
                <path d={qr.path} fill="currentColor" />
              </svg>
            </div>
          ) : null}
          <p
            className="max-w-full truncate font-mono text-body-sm text-muted-foreground"
            data-testid="mobile-server-link-origin"
          >
            {origin}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="mobile-server-link-copy"
            onClick={() => void copyLink()}
          >
            {copied ? (
              <>
                <Check className="size-3.5" aria-hidden="true" />
                <Trans>Copied</Trans>
              </>
            ) : (
              <>
                <Copy className="size-3.5" aria-hidden="true" />
                <Trans>Copy link</Trans>
              </>
            )}
          </Button>
        </div>
      ) : null}
    </SettingsGroup>
  );
}
