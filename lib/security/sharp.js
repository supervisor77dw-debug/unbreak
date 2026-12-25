// Decode only the formats the upload accepts. Every other libvips loader
// (SVG, AVIF/HEIF, GIF, TIFF, ...) stays off, whatever the file claims to be.
import sharp from 'sharp';

sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp'],
});

export default sharp;
