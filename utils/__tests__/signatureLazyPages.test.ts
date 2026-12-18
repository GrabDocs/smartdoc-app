import {
  applyDocumentPagesToSession,
  normalizeSignerPayload,
  runtimeDocNeedsPageImages,
} from '../signatureRuntime';
import type { SignerSessionPayload } from '../../types/signature';

describe('lazy document pages', () => {
  const basePayload: SignerSessionPayload = {
    is_my_turn: true,
    phone_verification_required: false,
    phone_verified: true,
    editable_field_keys: ['a:1'],
    sources: [
      {
        document_key: 'doc_a',
        document_id: 1,
        type: 'fillable',
        display_name: 'Doc A',
        pages_lazy: true,
        template_fields: [
          { id: 'a', rev: 1, type: 'signature', label: 'Sign', page: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.08 },
        ],
      },
      {
        document_key: 'doc_form',
        document_id: 2,
        type: 'form',
        display_name: 'Form',
        json_fields: [],
      },
    ],
  };

  it('marks fillable docs as pagesLazy when page_images are absent', () => {
    const session = normalizeSignerPayload('env1', basePayload);
    expect(session.documents[0].pages).toHaveLength(0);
    expect(session.documents[0].pagesLazy).toBe(true);
    expect(runtimeDocNeedsPageImages(session.documents[0])).toBe(true);
    expect(runtimeDocNeedsPageImages(session.documents[1])).toBe(false);
  });

  it('merges fetched page_images into the matching document only', () => {
    const session = normalizeSignerPayload('env1', basePayload);
    const next = applyDocumentPagesToSession(session, 'doc_a', {
      page_images: ['https://cdn.example/p1.png', 'https://cdn.example/p2.png'],
      template_id: 99,
    });
    expect(next.documents[0].pages).toHaveLength(2);
    expect(next.documents[0].pages[0].imageUrl).toContain('p1.png');
    expect(next.documents[0].pagesLazy).toBe(false);
    expect(next.documents[0].metadata.templateId).toBe(99);
    expect(next.documents[1].pages).toHaveLength(0);
  });
});
