-- Read-only support query. Run this first to find unresolved Seedream layer requests.
SELECT
  d.id AS decomposition_id,
  d.publisher_id,
  d.workspace_id,
  d.source_kind,
  d.source_image_generation_id,
  d.source_variant_id,
  d.source_slide_number,
  d.provider_submitted_at,
  d.created_at,
  b.id AS billing_id,
  b.reserved_credits,
  b.status AS billing_status,
  b.reconciled_by,
  b.reconciled_at,
  b.reconciliation_decision,
  b.reconciliation_evidence
FROM public.image_layer_decompositions AS d
JOIN public.image_layer_billing AS b ON b.id = d.billing_id
WHERE d.status = 'provider_unknown'
  AND b.status = 'reconciliation_required'
ORDER BY d.created_at;

-- After checking the matching request in the BytePlus console, run exactly one call below.
-- Replace every placeholder with the real values. The actor UUID must belong to a staff user.

-- Provider rejected the request or confirms that it was not billed:
-- SELECT * FROM public.reconcile_image_layer_provider_outcome(
--   '<decomposition-id>', '<staff-user-id>', 'provider_rejected',
--   '<BytePlus console evidence>', NULL, NULL, NULL
-- );

-- Provider accepted and billed the request, but its temporary assets are unrecoverable:
-- SELECT * FROM public.reconcile_image_layer_provider_outcome(
--   '<decomposition-id>', '<staff-user-id>', 'provider_accepted',
--   '<BytePlus console evidence>', <credits-charged>, <provider-item-count>, <provider-cost-usd>
-- );

-- Evidence remains inconclusive; financial and job statuses stay unresolved:
-- SELECT * FROM public.reconcile_image_layer_provider_outcome(
--   '<decomposition-id>', '<staff-user-id>', 'inconclusive',
--   '<what was checked and why it remains inconclusive>', NULL, NULL, NULL
-- );
