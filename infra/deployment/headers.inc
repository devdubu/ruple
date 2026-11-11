# Included wherever a location sets its own add_header, because those replace the inherited set.
# Radix injects scroll-lock <style> tags, so style-src keeps 'unsafe-inline'.
# Vite inlines small font subsets, so font-src allows data:.
# The route map fetches its style, tiles, sprites and glyphs from OpenFreeMap and decodes images through blob: URLs.
add_header Content-Security-Policy "default-src 'self'; connect-src 'self' https://tiles.openfreemap.org; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy same-origin always;
