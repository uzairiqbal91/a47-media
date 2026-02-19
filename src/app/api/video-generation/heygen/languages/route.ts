import { NextResponse } from 'next/server';

export async function GET() {
  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY;
  const url = 'https://api.heygen.com/v2/voices/locales';

  const headers = {
    accept: 'application/json',
    'x-api-key': HEYGEN_API_KEY || '',
  };

  const response = await fetch(url, { method: 'GET', headers });

  if (!response.ok) {
    return NextResponse.json({ error: 'Failed to fetch languages' }, { status: response.status });
  }

  const data = await response.json();
  return NextResponse.json(data.data || {});
}