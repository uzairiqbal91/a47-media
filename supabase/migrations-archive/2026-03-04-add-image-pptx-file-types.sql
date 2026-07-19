-- Add 'image' and 'pptx' to brand_documents.file_type CHECK constraint
-- Required for Brand Knowledge image/PPTX upload + visual analysis feature

ALTER TABLE brand_documents DROP CONSTRAINT brand_documents_file_type_check;
ALTER TABLE brand_documents ADD CONSTRAINT brand_documents_file_type_check
  CHECK (file_type IN ('pdf', 'docx', 'url', 'youtube', 'image', 'pptx'));
