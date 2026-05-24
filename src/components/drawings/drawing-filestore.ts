/** Same-origin path for stored file ids (manufacturer proof images, etc.). */
export function drawingFilestorePath(id: string): string {
  return `/api/filestore/${id}`;
}
