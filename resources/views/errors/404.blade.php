@include('errors.page', [
    'code' => 404,
    'title' => 'Page not found',
    'heading' => 'This page is no longer available.',
    'message' => 'The address may be outdated, or the requested resource may have been removed from ERNIE. You can continue in the public data portal or return to the application homepage.',
    'portalUrl' => route('portal.doi'),
    'portalLabel' => 'Explore the data portal',
])
