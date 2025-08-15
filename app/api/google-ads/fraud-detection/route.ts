import { NextRequest, NextResponse } from 'next/server';
import GoogleAdsService from '@/lib/google-ads';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { customerId, refreshToken, dateRange } = body;

    if (!customerId || !refreshToken) {
      return NextResponse.json(
        { error: 'Missing required parameters: customerId, refreshToken' },
        { status: 400 }
      );
    }

    // Initialize Google Ads service
    const googleAds = new GoogleAdsService({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      developer_token: process.env.GOOGLE_ADS_DEVELOPER_TOKEN!,
    });

    // Connect to customer account
    await googleAds.connectCustomer(customerId, refreshToken);

    // Get click performance data
    const clickData = await googleAds.getClickPerformanceData(dateRange || 'LAST_7_DAYS');
    
    // Analyze for fraud patterns
    const fraudAlerts = googleAds.analyzeClickFraud(clickData);

    // Get budget data for burn analysis
    const budgetData = await googleAds.getBudgetData();

    // Calculate summary statistics
    const totalClicks = clickData.reduce((sum, data) => sum + data.clicks, 0);
    const totalCost = clickData.reduce((sum, data) => sum + data.cost, 0);
    const totalConversions = clickData.reduce((sum, data) => sum + data.conversions, 0);
    const avgCPC = totalCost / totalClicks;
    const conversionRate = totalConversions / totalClicks;

    // Risk assessment
    const highRiskAlerts = fraudAlerts.filter(alert => alert.severity === 'high').length;
    const mediumRiskAlerts = fraudAlerts.filter(alert => alert.severity === 'medium').length;
    
    let riskLevel: 'low' | 'medium' | 'high' = 'low';
    if (highRiskAlerts > 0) riskLevel = 'high';
    else if (mediumRiskAlerts > 2) riskLevel = 'medium';

    return NextResponse.json({
      success: true,
      analysis: {
        riskLevel,
        totalAlerts: fraudAlerts.length,
        highRiskAlerts,
        mediumRiskAlerts,
        summary: {
          totalClicks,
          totalCost: parseFloat(totalCost.toFixed(2)),
          totalConversions,
          avgCPC: parseFloat(avgCPC.toFixed(2)),
          conversionRate: parseFloat((conversionRate * 100).toFixed(2)), // as percentage
        }
      },
      alerts: fraudAlerts,
      budgetData,
      recommendations: generateRecommendations(fraudAlerts, budgetData),
      timestamp: new Date().toISOString(),
    });

  } catch (error: any) {
    console.error('Fraud Detection Error:', error);
    return NextResponse.json(
      { 
        error: 'Failed to analyze fraud patterns', 
        details: error.message 
      },
      { status: 500 }
    );
  }
}

function generateRecommendations(alerts: any[], budgetData: any[]): string[] {
  const recommendations: string[] = [];

  // High-cost campaigns with low conversions
  budgetData.forEach(campaign => {
    if (campaign.burn_rate > 80 && campaign.clicks > 0) {
      const cpc = campaign.current_spend / campaign.clicks;
      if (cpc > 5) { // High CPC threshold
        recommendations.push(
          `Consider reducing bids for "${campaign.campaign_name}" - High CPC ($${cpc.toFixed(2)}) with ${campaign.burn_rate.toFixed(1)}% budget burn`
        );
      }
    }
  });

  // Bot pattern alerts
  const botAlerts = alerts.filter(alert => alert.type === 'bot_pattern');
  if (botAlerts.length > 0) {
    recommendations.push(
      `Detected ${botAlerts.length} unusual click patterns. Consider reviewing traffic sources and implementing IP exclusions.`
    );
  }

  // Budget burn alerts
  const budgetAlerts = alerts.filter(alert => alert.type === 'budget_burn');
  if (budgetAlerts.length > 0) {
    recommendations.push(
      `${budgetAlerts.length} campaigns showing rapid budget burn without conversions. Review keyword targeting and bid strategies.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push('No immediate fraud patterns detected. Continue monitoring for unusual activity.');
  }

  return recommendations;
}

export async function GET() {
  return NextResponse.json({
    message: 'Google Ads Fraud Detection API',
    description: 'Analyzes click patterns and budget data to detect potential fraud',
    endpoints: {
      POST: '/api/google-ads/fraud-detection'
    },
    parameters: {
      customerId: 'Google Ads customer ID',
      refreshToken: 'OAuth refresh token',
      dateRange: 'LAST_7_DAYS | LAST_30_DAYS | TODAY (optional)'
    }
  });
}