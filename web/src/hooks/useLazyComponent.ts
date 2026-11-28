import { useEffect, useState, type ComponentType } from 'react';

export interface LazyComponent<P> {
  Component: ComponentType<P> | null;
  /** Частина коду не завантажилась (немає мережі, сайт оновили). */
  failed: boolean;
}

/**
 * Компонент з окремої частини коду, який вантажиться, лише коли `wanted` уперше стає true (вікно відкрили,
 * з'явилось що показати). На відміну від `lazy` + Suspense збій завантаження не летить до межі помилок
 * маршруту (вона замінила б усю сторінку), а повертається як `failed`, і викликач показує запасний варіант.
 */
export function useLazyComponent<P>(load: () => Promise<ComponentType<P>>, wanted: boolean): LazyComponent<P> {
  const [loadOnce] = useState(() => load);
  const [Component, setComponent] = useState<ComponentType<P> | null>(null);
  const [failed, setFailed] = useState(false);
  const [requested, setRequested] = useState(wanted);
  if (wanted && !requested) setRequested(true);

  useEffect(() => {
    if (!requested || Component || failed) return;
    let current = true;
    loadOnce()
      .then((loaded) => {
        if (current) setComponent(() => loaded);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [requested, Component, failed, loadOnce]);

  return { Component, failed };
}
