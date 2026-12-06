import * as React from "react";
import { cn } from "@/lib/utils";

export type MascotMood = "live" | "lost" | "resting" | "alarmed";

export interface MascotProps {
  /** Expression and signal state. */
  mood?: MascotMood;
  className?: string;
  /** Accessible description; omit to keep the illustration decorative. */
  title?: string;
  /** Show the head and headset only, without the coat. */
  headOnly?: boolean;
  /**
   * Render inside a rounded app-icon tile with a noir backdrop and
   * window-blind light. Ignored when `headOnly` is set.
   */
  framed?: boolean;
}

const EYE = "#FFFDF8";

function Eyes({ mood }: { mood: MascotMood }) {
  switch (mood) {
    case "lost":
      // Wide eyes glancing up and to the side, looking for the page
      return (
        <g className="aoa-blink-eyes">
          <ellipse cx="166" cy="204" rx="13" ry="17" fill={EYE} />
          <ellipse cx="236" cy="204" rx="13" ry="17" fill={EYE} />
        </g>
      );
    case "resting":
      // Closed eyes: thin downward crescents
      return (
        <path
          d="M140 210 Q 162 232 184 210 Q 162 222 140 210 Z M216 210 Q 238 232 260 210 Q 238 222 216 210 Z"
          fill={EYE}
          stroke={EYE}
          strokeWidth="3"
          strokeLinejoin="round"
        />
      );
    case "alarmed":
      return (
        <path
          d="M144 196 L 178 212 L 144 228 M256 196 L 222 212 L 256 228"
          fill="none"
          stroke={EYE}
          strokeWidth="11"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    default:
      // Happy tapered crescents, thick in the middle
      return (
        <path
          className="aoa-blink-eyes"
          d="M134 228 Q 160 170 186 228 Q 160 198 134 228 Z M214 228 Q 240 170 266 228 Q 240 198 214 228 Z"
          fill={EYE}
          stroke={EYE}
          strokeWidth="4"
          strokeLinejoin="round"
        />
      );
  }
}

function Waves({ mood }: { mood: MascotMood }) {
  if (mood === "resting") {
    return (
      <g
        fill="#A8A39B"
        fontFamily="var(--font-mono), monospace"
        fontWeight="600"
      >
        <text x="338" y="130" fontSize="26">
          z
        </text>
        <text x="360" y="100" fontSize="20" opacity="0.6">
          z
        </text>
        <text x="378" y="76" fontSize="14" opacity="0.35">
          z
        </text>
      </g>
    );
  }
  const lost = mood === "lost" || mood === "alarmed";
  const stroke = lost ? "#7A746B" : "#FF6A2B";
  return (
    <g
      fill="none"
      stroke={stroke}
      strokeLinecap="round"
      strokeWidth="5"
      strokeDasharray={lost ? "2 11" : undefined}
    >
      <path
        className={lost ? undefined : "aoa-wave"}
        d="M350 118 Q 368 136 350 154"
        opacity="0.9"
      />
      <path
        className={lost ? undefined : "aoa-wave"}
        style={{ "--d": "300ms" } as React.CSSProperties}
        d="M364 98 Q 394 136 364 174"
        opacity="0.55"
      />
      <path
        className={lost ? undefined : "aoa-wave"}
        style={{ "--d": "600ms" } as React.CSSProperties}
        d="M378 80 Q 420 136 378 192"
        opacity="0.25"
      />
    </g>
  );
}

const HEAD = { x: 82, y: 100, w: 236, h: 202, rx: 110, ry: 100 };
const VISOR = { x: 110, y: 150, w: 180, h: 118, rx: 58 };
const COAT = "M22 470 C 30 392, 96 344, 200 338 C 304 344, 370 392, 378 470 Z";
const COLLAR_L =
  "M200 334 C 168 328 138 316 112 300 C 98 330 100 364 118 392 C 140 386 164 372 186 352 Z";
const COLLAR_R =
  "M200 334 C 232 328 262 316 288 300 C 302 330 300 364 282 392 C 260 386 236 372 214 352 Z";
const LAPEL_L = "M186 352 C 164 372 140 386 118 392 L 150 430 L 198 470 Z";
const LAPEL_R = "M214 352 C 236 372 260 386 282 392 L 250 430 L 202 470 Z";

/**
 * The agentsOnAir mascot: a helmeted broadcast agent in a tweed overcoat,
 * wearing a padded headset with an orange boom mic. Rendered in a noir,
 * monochrome style where the mic is the only colour.
 */
export function Mascot({
  mood = "live",
  className,
  title,
  headOnly = false,
  framed = false,
}: MascotProps) {
  const uid = React.useId().replace(/:/g, "");
  const id = (name: string) => `aoa-m-${name}-${uid}`;
  const url = (name: string) => `url(#${id(name)})`;
  const micLit = mood === "live";
  const tile = framed && !headOnly;

  const viewBox = headOnly
    ? "28 48 352 290"
    : tile
      ? "14 44 392 392"
      : "0 0 420 470";

  return (
    <svg
      viewBox={viewBox}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cn("overflow-visible", className)}
    >
      <defs>
        {/* ---------- Materials ---------- */}
        <radialGradient id={id("shell")} cx="34%" cy="26%" r="82%">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.3" stopColor="#F3F1ED" />
          <stop offset="0.6" stopColor="#D2CEC7" />
          <stop offset="0.84" stopColor="#8C877F" />
          <stop offset="1" stopColor="#45423D" />
        </radialGradient>
        <radialGradient id={id("visor")} cx="40%" cy="30%" r="80%">
          <stop offset="0" stopColor="#24221F" />
          <stop offset="0.55" stopColor="#0C0B0A" />
          <stop offset="1" stopColor="#020202" />
        </radialGradient>
        <radialGradient id={id("eyeBloom")} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id("coat")} x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor="#45423D" />
          <stop offset="0.45" stopColor="#262422" />
          <stop offset="1" stopColor="#121110" />
        </linearGradient>
        <linearGradient id={id("collar")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#55514B" />
          <stop offset="0.6" stopColor="#3A3732" />
          <stop offset="1" stopColor="#1A1917" />
        </linearGradient>
        <linearGradient id={id("band")} x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0" stopColor="#5E5953" />
          <stop offset="0.5" stopColor="#2E2B28" />
          <stop offset="1" stopColor="#151413" />
        </linearGradient>
        <radialGradient id={id("cup")} cx="32%" cy="28%" r="85%">
          <stop offset="0" stopColor="#6A655E" />
          <stop offset="0.35" stopColor="#2C2A27" />
          <stop offset="1" stopColor="#0A0A09" />
        </radialGradient>
        <radialGradient id={id("cushion")} cx="40%" cy="35%" r="75%">
          <stop offset="0" stopColor="#3E3A36" />
          <stop offset="1" stopColor="#0E0D0C" />
        </radialGradient>
        <radialGradient id={id("mic")} cx="32%" cy="28%" r="80%">
          <stop offset="0" stopColor={micLit ? "#FFC49A" : "#9A948B"} />
          <stop offset="0.3" stopColor={micLit ? "#FF7A35" : "#6A655E"} />
          <stop offset="0.7" stopColor={micLit ? "#C8380A" : "#3A3733"} />
          <stop offset="1" stopColor={micLit ? "#6E1E04" : "#161514"} />
        </radialGradient>
        <radialGradient id={id("micBounce")} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#FF6A2B" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FF6A2B" stopOpacity="0" />
        </radialGradient>

        {/* Herringbone tweed weave */}
        <pattern
          id={id("tweed")}
          width="8"
          height="5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-6)"
        >
          <path
            d="M0 5 L4 0 L8 5"
            fill="none"
            stroke="#B5AFA6"
            strokeWidth="1.2"
            strokeOpacity="0.32"
          />
          <path
            d="M0 2.5 L2 0 M6 0 L8 2.5"
            fill="none"
            stroke="#000"
            strokeWidth="1"
            strokeOpacity="0.35"
          />
        </pattern>
        <pattern
          id={id("tweedFine")}
          width="5"
          height="3.4"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-12)"
        >
          <path
            d="M0 3.4 L2.5 0 L5 3.4"
            fill="none"
            stroke="#B5AFA6"
            strokeWidth="0.9"
            strokeOpacity="0.3"
          />
        </pattern>

        {/* Light falloff (key light from upper left) */}
        <linearGradient
          id={id("shadeFall")}
          x1="0.15"
          y1="0.05"
          x2="0.95"
          y2="1"
        >
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="0.5" stopColor="#000" stopOpacity="0.15" />
          <stop offset="1" stopColor="#000" stopOpacity="0.7" />
        </linearGradient>

        {/* ---------- Filters ---------- */}
        <filter id={id("grain")} x="0" y="0" width="100%" height="100%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.9"
            numOctaves="3"
            seed="7"
            stitchTiles="stitch"
            result="noise"
          />
          <feColorMatrix in="noise" type="saturate" values="0" result="mono" />
          <feComponentTransfer in="mono" result="soft">
            <feFuncR type="linear" slope="0.7" intercept="0.15" />
            <feFuncG type="linear" slope="0.7" intercept="0.15" />
            <feFuncB type="linear" slope="0.7" intercept="0.15" />
            <feFuncA type="linear" slope="0" intercept="1" />
          </feComponentTransfer>
          <feBlend in="soft" in2="SourceGraphic" mode="soft-light" result="b" />
          <feComposite in="b" in2="SourceGraphic" operator="in" />
        </filter>
        <filter
          id={id("fabric")}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="420"
          height="470"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.7"
            numOctaves="2"
            seed="3"
            result="fuzz"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="fuzz"
            scale="3"
            xChannelSelector="R"
            yChannelSelector="G"
            result="frayed"
          />
          <feTurbulence
            type="fractalNoise"
            baseFrequency="1.4"
            numOctaves="2"
            seed="11"
            result="noise"
          />
          <feColorMatrix in="noise" type="saturate" values="0" result="mono" />
          <feComponentTransfer in="mono" result="soft">
            <feFuncA type="linear" slope="0" intercept="1" />
          </feComponentTransfer>
          <feBlend in="soft" in2="frayed" mode="soft-light" result="b" />
          <feComposite in="b" in2="frayed" operator="in" />
        </filter>
        <filter id={id("blur2")} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2" />
        </filter>
        <filter id={id("blur6")} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <filter id={id("blur14")} x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
        <filter
          id={id("glow")}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="420"
          height="470"
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.5" result="b1" />
          <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="b2" />
          <feMerge>
            <feMergeNode in="b2" />
            <feMergeNode in="b2" />
            <feMergeNode in="b1" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter
          id={id("micGlow")}
          x="-120%"
          y="-120%"
          width="340%"
          height="340%"
        >
          <feGaussianBlur stdDeviation="10" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>

        {/* ---------- Clips ---------- */}
        <clipPath id={id("head")}>
          <rect
            x={HEAD.x}
            y={HEAD.y}
            width={HEAD.w}
            height={HEAD.h}
            rx={HEAD.rx}
            ry={HEAD.ry}
          />
        </clipPath>
        <clipPath id={id("visorClip")}>
          <rect
            x={VISOR.x}
            y={VISOR.y}
            width={VISOR.w}
            height={VISOR.h}
            rx={VISOR.rx}
          />
        </clipPath>
        <clipPath id={id("coatClip")}>
          <path d={COAT} />
        </clipPath>

        {tile && (
          <>
            <clipPath id={id("tile")}>
              <rect x="6" y="36" width="408" height="408" rx="92" />
            </clipPath>
            <linearGradient id={id("wall")} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#5A5753" />
              <stop offset="0.5" stopColor="#3A3835" />
              <stop offset="1" stopColor="#161514" />
            </linearGradient>
            <radialGradient id={id("vignette")} cx="45%" cy="40%" r="75%">
              <stop offset="0.55" stopColor="#000" stopOpacity="0" />
              <stop offset="1" stopColor="#000" stopOpacity="0.65" />
            </radialGradient>
            <radialGradient id={id("stripeFade")} cx="10%" cy="10%" r="90%">
              <stop offset="0" stopColor="#fff" stopOpacity="1" />
              <stop offset="0.7" stopColor="#fff" stopOpacity="0.2" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </radialGradient>
            <mask id={id("stripeMask")}>
              <rect
                x="0"
                y="30"
                width="420"
                height="420"
                fill={url("stripeFade")}
              />
            </mask>
          </>
        )}
      </defs>

      <g clipPath={tile ? url("tile") : undefined}>
        {/* ---------- Backdrop ---------- */}
        {tile && (
          <g>
            <rect x="0" y="30" width="420" height="420" fill={url("wall")} />
            <g mask={url("stripeMask")} filter={url("blur6")} opacity="0.55">
              <g transform="rotate(-36 160 200)" fill="#F4F1EC">
                <rect x="-120" y="40" width="420" height="20" />
                <rect x="-120" y="82" width="420" height="22" />
                <rect x="-120" y="126" width="420" height="22" />
                <rect x="-120" y="170" width="420" height="20" />
                <rect x="-120" y="212" width="420" height="18" />
              </g>
            </g>
            {/* Shadow the figure throws on the wall */}
            <ellipse
              cx="268"
              cy="250"
              rx="140"
              ry="130"
              fill="#000"
              opacity="0.35"
              filter={url("blur14")}
            />
            <rect
              x="0"
              y="30"
              width="420"
              height="420"
              fill="#5A5753"
              filter={url("grain")}
              opacity="0.35"
            />
          </g>
        )}

        {/* ---------- Coat ---------- */}
        {!headOnly && (
          <g>
            <g filter={url("fabric")}>
              <path d={COAT} fill={url("coat")} />
              <path d={COAT} fill={url("tweed")} />
              <path d={COAT} fill={url("shadeFall")} />
            </g>
            {/* Seams, pocket flap and buttons */}
            <g clipPath={url("coatClip")}>
              <path
                d="M92 470 C 96 430 104 400 120 384 M308 470 C 304 430 296 400 280 384"
                fill="none"
                stroke="#0A0A09"
                strokeOpacity="0.55"
                strokeWidth="3"
              />
              <path
                d="M60 440 L 108 432"
                fill="none"
                stroke="#0A0A09"
                strokeOpacity="0.6"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </g>

            {/* Dark scarf in the V of the coat */}
            <path d="M176 350 L 200 470 L 224 350 Z" fill="#0C0B0A" />
            <path d="M200 360 L 200 470" stroke="#2A2724" strokeWidth="2" />

            {/* Lapels */}
            <g filter={url("fabric")}>
              <path d={LAPEL_L} fill={url("collar")} />
              <path d={LAPEL_L} fill={url("tweedFine")} />
              <path d={LAPEL_R} fill={url("collar")} />
              <path d={LAPEL_R} fill={url("tweedFine")} />
              <path d={LAPEL_R} fill={url("shadeFall")} />
            </g>
            <path
              d="M118 392 L 150 430 L 198 470 M282 392 L 250 430 L 202 470"
              fill="none"
              stroke="#0A0A09"
              strokeOpacity="0.5"
              strokeWidth="2.5"
            />
            <circle cx="232" cy="446" r="6" fill="#0E0D0C" />
            <circle cx="230.5" cy="444.5" r="2" fill="#6A655E" />

            {/* Popped collar */}
            <g filter={url("fabric")}>
              <path d={COLLAR_L} fill={url("collar")} />
              <path d={COLLAR_L} fill={url("tweedFine")} />
              <path d={COLLAR_R} fill={url("collar")} />
              <path d={COLLAR_R} fill={url("tweedFine")} />
              <path d={COLLAR_R} fill={url("shadeFall")} />
            </g>
            <path
              d="M112 300 C 98 330 100 364 118 392"
              fill="none"
              stroke="#D8D3CB"
              strokeOpacity="0.35"
              strokeWidth="2"
              filter={url("blur2")}
            />

            {/* Contact shadow under the head */}
            <ellipse
              cx="206"
              cy="318"
              rx="104"
              ry="24"
              fill="#000"
              opacity="0.7"
              filter={url("blur6")}
            />
          </g>
        )}

        {/* ---------- Head ---------- */}
        <g transform="rotate(-4 200 210)">
          {/* Shell */}
          <rect
            x={HEAD.x}
            y={HEAD.y}
            width={HEAD.w}
            height={HEAD.h}
            rx={HEAD.rx}
            ry={HEAD.ry}
            fill={url("shell")}
          />
          <g clipPath={url("head")}>
            {/* Core shadow lower right */}
            <ellipse
              cx="290"
              cy="290"
              rx="120"
              ry="80"
              fill="#000"
              opacity="0.45"
              filter={url("blur14")}
            />
            {/* Shadow under the headband */}
            <path
              d="M96 196 C 92 104, 308 104, 304 196"
              fill="none"
              stroke="#000"
              strokeOpacity="0.35"
              strokeWidth="22"
              filter={url("blur6")}
            />
            {/* Warm bounce from the mic */}
            {micLit && (
              <ellipse
                cx="150"
                cy="300"
                rx="70"
                ry="40"
                fill={url("micBounce")}
              />
            )}
            <rect
              x={HEAD.x}
              y={HEAD.y}
              width={HEAD.w}
              height={HEAD.h}
              fill="#fff"
              filter={url("grain")}
              opacity="0.25"
            />
          </g>
          {/* Specular highlights */}
          <ellipse
            cx="140"
            cy="140"
            rx="46"
            ry="22"
            fill="#fff"
            opacity="0.85"
            transform="rotate(-28 140 140)"
            filter={url("blur6")}
          />
          <ellipse
            cx="132"
            cy="134"
            rx="14"
            ry="6"
            fill="#fff"
            transform="rotate(-28 132 134)"
          />

          {/* Visor recess shadow */}
          <rect
            x={VISOR.x - 6}
            y={VISOR.y - 4}
            width={VISOR.w + 12}
            height={VISOR.h + 14}
            rx={VISOR.rx + 6}
            fill="#000"
            opacity="0.4"
            filter={url("blur6")}
          />
          {/* Visor glass */}
          <rect
            x={VISOR.x}
            y={VISOR.y}
            width={VISOR.w}
            height={VISOR.h}
            rx={VISOR.rx}
            fill={url("visor")}
          />
          <g clipPath={url("visorClip")}>
            <ellipse cx="200" cy="208" rx="96" ry="54" fill={url("eyeBloom")} />
            {/* Glass sheen across the top */}
            <path
              d="M128 184 C 150 160 230 154 272 172"
              fill="none"
              stroke="#fff"
              strokeOpacity="0.22"
              strokeWidth="10"
              strokeLinecap="round"
              filter={url("blur6")}
            />
            <path
              d="M140 168 C 168 158 210 156 244 160"
              fill="none"
              stroke="#fff"
              strokeOpacity="0.35"
              strokeWidth="3"
              strokeLinecap="round"
              filter={url("blur2")}
            />
            {/* Inner rim reflection */}
            <rect
              x={VISOR.x + 2}
              y={VISOR.y + 2}
              width={VISOR.w - 4}
              height={VISOR.h - 4}
              rx={VISOR.rx - 2}
              fill="none"
              stroke="#fff"
              strokeOpacity="0.08"
              strokeWidth="3"
            />
          </g>
          <rect
            x={VISOR.x}
            y={VISOR.y}
            width={VISOR.w}
            height={VISOR.h}
            rx={VISOR.rx}
            fill="none"
            stroke="#000"
            strokeOpacity="0.7"
            strokeWidth="2.5"
          />
          <g filter={url("glow")}>
            <Eyes mood={mood} />
          </g>

          {/* ---------- Headset ---------- */}
          {/* Padded tweed headband */}
          <g filter={url("fabric")}>
            <path
              d="M80 206 C 74 66, 326 66, 320 206"
              fill="none"
              stroke={url("band")}
              strokeWidth="22"
              strokeLinecap="round"
            />
            <path
              d="M80 206 C 74 66, 326 66, 320 206"
              fill="none"
              stroke={url("tweedFine")}
              strokeWidth="22"
              strokeLinecap="round"
            />
          </g>
          <path
            d="M82 200 C 77 60, 323 60, 318 200"
            pathLength={100}
            strokeDasharray="6 34 0 100"
            fill="none"
            stroke="#fff"
            strokeOpacity="0.28"
            strokeWidth="3"
            strokeLinecap="round"
            filter={url("blur2")}
          />
          {/* Stitching */}
          <path
            d="M90 196 C 86 84, 314 84, 310 196"
            fill="none"
            stroke="#0A0A09"
            strokeOpacity="0.6"
            strokeWidth="1.4"
            strokeDasharray="4 4"
          />

          {/* Ear cups */}
          {[
            { cx: 76, light: true },
            { cx: 324, light: false },
          ].map(({ cx, light }) => (
            <g key={cx}>
              <ellipse
                cx={cx + (light ? 8 : -8)}
                cy="214"
                rx="26"
                ry="44"
                fill={url("cushion")}
              />
              <ellipse cx={cx} cy="212" rx="32" ry="46" fill={url("cup")} />
              <ellipse
                cx={cx}
                cy="212"
                rx="20"
                ry="32"
                fill="none"
                stroke="#000"
                strokeOpacity="0.5"
                strokeWidth="2"
              />
              <ellipse
                cx={cx - 10}
                cy="186"
                rx="8"
                ry="14"
                fill="#fff"
                opacity={light ? 0.45 : 0.15}
                transform={`rotate(-20 ${cx - 10} 186)`}
                filter={url("blur2")}
              />
            </g>
          ))}
          {/* On-air light on the left cup */}
          <circle
            cx="66"
            cy="232"
            r="4"
            fill={micLit ? "#FF6A2B" : "#3A3733"}
            filter={micLit ? url("micGlow") : undefined}
          />

          {/* Boom mic */}
          <path
            d="M86 250 C 90 306, 126 326, 166 312"
            fill="none"
            stroke="#0E0D0C"
            strokeWidth="8"
            strokeLinecap="round"
          />
          <path
            d="M88 256 C 94 300, 124 318, 160 310"
            fill="none"
            stroke="#fff"
            strokeOpacity="0.2"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <g transform="rotate(-14 186 306)">
            <rect
              x="158"
              y="298"
              width="12"
              height="16"
              rx="3"
              fill="#141312"
            />
            <g filter={micLit ? url("micGlow") : undefined}>
              <ellipse cx="192" cy="306" rx="30" ry="22" fill={url("mic")} />
            </g>
            {/* Grille band */}
            <path
              d="M178 287 C 172 298 172 314 178 325"
              fill="none"
              stroke="#000"
              strokeOpacity="0.4"
              strokeWidth="2.5"
            />
            <path
              d="M184 285 C 179 298 179 314 184 327"
              fill="none"
              stroke="#fff"
              strokeOpacity="0.18"
              strokeWidth="1.5"
            />
            <ellipse
              cx="196"
              cy="294"
              rx="12"
              ry="5"
              fill="#fff"
              opacity="0.8"
              transform="rotate(-8 196 294)"
            />
            <ellipse
              cx="208"
              cy="316"
              rx="6"
              ry="3"
              fill="#fff"
              opacity="0.3"
              transform="rotate(-30 208 316)"
            />
          </g>
        </g>

        {tile && (
          <rect
            x="0"
            y="30"
            width="420"
            height="420"
            fill={url("vignette")}
            pointerEvents="none"
          />
        )}
      </g>

      {tile && (
        <rect
          x="6.5"
          y="36.5"
          width="407"
          height="407"
          rx="91.5"
          fill="none"
          stroke="#fff"
          strokeOpacity="0.08"
        />
      )}

      <Waves mood={mood} />
    </svg>
  );
}
