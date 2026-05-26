import { describe, expect, test } from 'bun:test';
import { publicArticlePageClassName, publicArticleUsesTracingBeam } from '../src/features/articles/components/PublicArticleView';

describe('public article view layout', () => {
  test('uses a bounded scroll container because the app shell hides root overflow', () => {
    expect(publicArticlePageClassName).toContain('h-screen');
    expect(publicArticlePageClassName).toContain('overflow-y-auto');
    expect(publicArticlePageClassName).not.toContain('min-h-screen overflow-auto');
  });

  test('wraps the readable article body with the tracing beam effect', () => {
    expect(publicArticleUsesTracingBeam).toBe(true);
  });
});
