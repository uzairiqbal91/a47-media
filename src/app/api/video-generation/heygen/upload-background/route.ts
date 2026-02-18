import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY;
  const url = 'https://upload.heygen.com/v1/asset';

  const formData = await req.formData();
  const file = formData.get('file') as File;

  if (!file) {
    return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
  }

  const headers = {
    accept: 'application/json',
    'X-API-KEY': HEYGEN_API_KEY || '',
    'Content-Type': file.type,
  };

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: file,
  });

  if (!response.ok) {
    const text = await response.text();
    return NextResponse.json({ error: text }, { status: response.status });
  }

  const data = await response.json();
  return NextResponse.json(data);
}