
import { useEffect, useState } from "react";
import { apiImageUrl } from "../../services/apiClient.js";
import { getSession } from "../../services/authService.js";

export default function Avatar({
  initials,
  src,
  size = 38,
  className = "bg-primary",
  ringed = false,
}) {
  const [imageSrc, setImageSrc] = useState(null);

  useEffect(() => {
    if (!src) {
      setImageSrc(null);
      return;
    }

    // Local preview: display data URLs directly.
    if (src.startsWith("data:") || src.startsWith("blob:")) {
      setImageSrc(src);
      return;
    }

    let active = true;
    let objectUrl = null;

    const loadImage = async () => {
      try {
        const token = getSession()?.token;

        if (!token) {
          setImageSrc(null);
          return;
        }

        // Backend avatar URLs start with /api, already included in BASE_URL.
        const path = src.replace(/^\/api(?=\/)/, "");
        objectUrl = await apiImageUrl(path, token);

        if (active) {
          setImageSrc(objectUrl);
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      } catch {
        if (active) setImageSrc(null);
      }
    };

    setImageSrc(null);
    loadImage();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  return (
    <span
      className={[
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold text-white",
        ringed ? "border-2 border-ink" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ width: size, height: size, fontSize: size * 0.35 }}
    >
      {imageSrc ? (
        <img
          src={imageSrc}
          alt=""
          className="size-full rounded-full object-cover"
        />
      ) : (
        initials
      )}
    </span>
  );
}
