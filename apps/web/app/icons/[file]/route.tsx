import { ImageResponse } from "next/og";
import { marginMark } from "../../../components/ui/icon";

export function GET(request: Request) {
  const path = new URL(request.url).pathname;
  if (!/^\/icons\/(192|512|maskable)\.png$/.test(path)) return new Response(null, { status: 404 });
  const size = path === "/icons/192.png" ? 192 : 512;
  const mark = size * (path === "/icons/maskable.png" ? 0.8 : 1);
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", alignItems: "center", justifyContent: "center", background: "#702846" }}>
      <svg width={mark} height={mark} viewBox="2 0 24 24" fill="none" stroke="#fcfbf8" strokeWidth={1.7} strokeLinecap="round">
        <path d={marginMark} />
      </svg>
    </div>,
    { width: size, height: size },
  );
}
