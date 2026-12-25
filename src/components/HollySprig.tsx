/**
 * Defringed, anti-aliased copy of the user's traditional holly & berries artwork
 * (226x181 RGBA with soft feathered edges and zero white matte halo),
 * positioned to match the header mockup.
 */
const HOLLY_IMAGE_PATH =
  `${import.meta.env.BASE_URL}assets/aistudio/holly-soft.png`;

export function HollyHeaderArtwork() {
  return (
    <div
      aria-hidden="true"
      className="holly-header-artwork pointer-events-none select-none absolute z-20"
    >
      <img
        src={HOLLY_IMAGE_PATH}
        alt=""
        width={226}
        height={181}
        draggable={false}
        decoding="sync"
        className="block w-full h-auto pointer-events-none select-none drop-shadow-[0_4px_7px_rgba(10,22,14,0.34)]"
      />
    </div>
  );
}

/**
 * Four subtle slotted antique brass corner screws seated flush in the chassis corners.
 */
export function BrassCornerScrews() {
  const positions = [
    { cls: 'top-2 left-2', rot: 'rotate-12' },
    { cls: 'top-2 right-2', rot: '-rotate-24' },
    { cls: 'bottom-2 left-2', rot: 'rotate-45' },
    { cls: 'bottom-2 right-2', rot: '-rotate-12' },
  ];

  return (
    <>
      {positions.map((pos, idx) => (
        <span
          key={idx}
          aria-hidden="true"
          className={`pointer-events-none select-none absolute ${pos.cls} w-2.5 h-2.5 rounded-full z-10 brass-screw ${pos.rot}`}
        />
      ))}
    </>
  );
}
