import { useEffect } from 'react';
import { useRouter } from 'next/router';

export default function MyProducts() {
  const router = useRouter();

  useEffect(() => {
    // Redirect to the admin area
    router.replace('/admin/products');
  }, []);

  return null;
}
