import { NextRequest, NextResponse } from 'next/server';
import GoogleAdsService from '@/lib/google-ads';
import { config } from '@/lib/config';
import { supabase } from '@/lib/supabase';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { customerId, refreshToken, googleAdsAccountId } = body;

    if (!customerId || !refreshToken || !googleAdsAccountId) {
      return NextResponse.json(
        { error: 'Missing required parameters' },
        { status: 400 }
      );
    }

    // Initialize Google Ads service
    const googleAds = new GoogleAdsService({
      client_id: config.googleAds.clientId,
      client_secret: config.googleAds.clientSecret,
      developer_token: config.googleAds.developerToken,
    });

    // Connect to customer account
    await googleAds.connectCustomer(customerId, refreshToken);

    // Sync performance data
    const clickData = await googleAds.getClickPerformanceData('LAST_7_DAYS');
    const searchTerms = await googleAds.getSearchTermsData('LAST_30_DAYS');
    const budgetData = await googleAds.getBudgetData();

    // Analyze for fraud
    const fraudAlerts = googleAds.analyzeClickFraud(clickData);
    const suggestedNegatives = googleAds.analyzeSearchTerms(searchTerms);

    // Calculate summary metrics
    const totalClicks = clickData.reduce((sum, data) => sum + data.clicks, 0);
    const totalCost = clickData.reduce((sum, data) => sum + data.cost, 0);
    const totalConversions = clickData.reduce((sum, data) => sum + data.conversions, 0);
    const fraudClicksDetected = fraudAlerts.filter(alert => alert.type === 'bot_pattern').length;
    const potentialSavings = searchTerms
      .filter(term => suggestedNegatives.includes(term.search_term))
      .reduce((sum, term) => sum + term.cost, 0);

    // Store performance snapshot
    const today = new Date().toISOString().split('T')[0];
    const { error: snapshotError } = await supabase
      .from('performance_snapshots')
      .upsert({
        google_ads_account_id: googleAdsAccountId,
        date: today,
        total_clicks: totalClicks,
        total_cost: totalCost,
        total_conversions: totalConversions,
        fraud_clicks_detected: fraudClicksDetected,
        budget_saved: potentialSavings,
        negative_keywords_added: suggestedNegatives.length,
        data: {
          clickData,
          budgetData,
          fraudAlerts,
          suggestedNegatives,
        },
        updated_at: new Date().toISOString(),
      }, {
        onConflict: 'google_ads_account_id,date'
      });

    if (snapshotError) {
      console.error('Failed to save performance snapshot:', snapshotError);
    }

    // Store fraud alerts
    for (const alert of fraudAlerts) {
      const { error: alertError } = await supabase
        .from('fraud_alerts')
        .insert({
          google_ads_account_id: googleAdsAccountId,
          alert_type: alert.type,
          severity: alert.severity,
          message: alert.message,
          data: alert.data,
          created_at: alert.timestamp.toISOString(),
        });

      if (alertError) {
        console.error('Failed to save fraud alert:', alertError);
      }
    }

    // Store suggested negative keywords
    for (const keyword of suggestedNegatives.slice(0, 50)) { // Limit to top 50
      const relatedTerm = searchTerms.find(term => term.search_term.includes(keyword));
      const { error: keywordError } = await supabase
        .from('negative_keywords')
        .insert({
          google_ads_account_id: googleAdsAccountId,
          keyword,
          match_type: 'PHRASE',
          cost_saved: relatedTerm?.cost || 0,
          clicks_blocked: relatedTerm?.clicks || 0,
          campaign_name: relatedTerm?.campaign || 'Unknown',
          status: 'active',
        });

      if (keywordError && keywordError.code !== '23505') { // Ignore duplicate errors
        console.error('Failed to save negative keyword:', keywordError);
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Data sync completed successfully',
      summary: {
        totalClicks,
        totalCost: parseFloat(totalCost.toFixed(2)),
        totalConversions,
        fraudAlertsGenerated: fraudAlerts.length,
        negativeKeywordsSuggested: suggestedNegatives.length,
        potentialSavings: parseFloat(potentialSavings.toFixed(2)),
      },
      timestamp: new Date().toISOString(),
    });

  } catch (error: any) {
    console.error('Sync API error:', error);
    return NextResponse.json(
      { 
        error: 'Failed to sync Google Ads data', 
        details: error.message 
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    message: 'Google Ads Data Sync API',
    description: 'Synchronizes Google Ads data and stores performance metrics',
    endpoints: {
      POST: '/api/google-ads/sync'
    }
  });
}