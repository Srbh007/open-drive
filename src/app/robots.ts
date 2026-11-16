// Purpose: Open Drive is private; tell every crawler to stay out (prd §6).
import type { MetadataRoute } from "next"

export default function robots(): MetadataRoute.Robots {
  // Private portal: nothing is indexed except the public legal pages Google's OAuth review must reach.
  return { rules: [{ userAgent: "*", allow: ["/privacy", "/terms"], disallow: "/" }] }
}
