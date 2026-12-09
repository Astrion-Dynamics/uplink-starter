/**
 * Uplink images with their file name in the address:
 * /api/media/{id}/sunset-over-the-dock.jpg?v=3. Written by the Uplink installer.
 *
 * The name comes from the image's title in Uplink. The id alone decides which
 * file is sent, so a name from before a rename (or any other) still serves the
 * same image; ../route.ts answers with a canonical link to the current name.
 */
import { GET as serveImage } from '../route';

export async function GET(request: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id } = await params;
  return serveImage(request, { params: Promise.resolve({ id }) });
}
