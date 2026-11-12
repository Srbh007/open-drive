// Purpose: Open Drive is private; tell every crawler to stay out (prd §6).
import type { MetadataRoute } from "next"

export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] }
}
